-- BFP Logistics Database System: automatic backups.
-- Run once, after contact-number.sql, in the Supabase SQL Editor. Put your own project address in it,
-- where it says functions/v1/backup.
-- Every night at 10:00 PM Philippine time, the backup function on Supabase's server emails a copy of
-- the data from the station's Gmail to itself. So the copies are outside Supabase, and only someone who
-- can open that Gmail can read them. Passwords and codes are never in them, not even scrambled.
-- To put a copy back, see restore.sql.

create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;

-- Adds the new kind to whatever kinds are allowed now.
do $$
declare v_kinds text[];
begin
  -- The list is stored as 'a', 'b' or as '{a,b}', so both are read.
  select array_agg(distinct k order by k) into v_kinds from (
    select pg_catalog.regexp_split_to_table(m[1], '[{},]') as k from pg_catalog.pg_constraint, regexp_matches(pg_catalog.pg_get_constraintdef(oid), '''([a-z_{},]+)''', 'g') as m
      where conname = 'activity_kind_check' and conrelid = 'private.activity'::regclass) t
    where k <> '';
  if coalesce(cardinality(v_kinds), 0) < 10 then raise exception 'activity kinds not found'; end if;
  alter table private.activity drop constraint activity_kind_check;
  execute format('alter table private.activity add constraint activity_kind_check check (kind in (%s))',
    (select string_agg(quote_literal(k), ', ') from unnest(v_kinds || array['backup_failed']) k));
end $$;

-- One row for each night. Only the hash of the key is kept.
create table private.backups (
  day        date primary key default private.today(),
  state      text not null default 'sending' check (state in ('sending', 'sent', 'failed')),
  attempts   integer not null default 1,
  key_hash   text not null unique,
  tried_at   timestamptz not null default now(),
  records    integer
);
alter table private.backups enable row level security;
revoke all on private.backups from public, anon, authenticated;
comment on table private.backups is 'The automatic backups. sent: Gmail accepted it.';

/* The sheets of the Excel file. This is make_backup() as it was, without its check and its line in the
   activity log. Both backups use it, so change the sheets here from now on. Nobody can call it directly. */
do $$
declare
  v_whole text := pg_get_functiondef('public.make_backup()'::regprocedure);
  v_part text;
begin
  foreach v_part in array array['FUNCTION public.make_backup()', 'v_actor uuid := private.require_superadmin();', 'perform private.log(''backup'', v_actor);'] loop
    if (length(v_whole) - length(replace(v_whole, v_part, ''))) / length(v_part) <> 1 then
      raise exception 'make_backup() is not the one this expects.';
    end if;
    v_whole := replace(v_whole, v_part, case when v_part like 'FUNCTION%' then 'FUNCTION private.backup_sheets()' else '' end);
  end loop;
  execute v_whole;
end $$;
-- Stable: it sees the data of one moment, also when somebody stores something meanwhile.
alter function private.backup_sheets() stable;

create or replace function public.make_backup() returns json
language plpgsql security definer set search_path = '' as $$
begin
  perform private.log('backup', private.require_superadmin());
  return private.backup_sheets();
end $$;

/* Everything needed to put the data back. Every table of the public schema is in it by itself, also
   ones that are added later. A new table in the private schema has to be named here. Left out on
   purpose: scrambled passwords, codes, permits, wrong passwords and keys. */
create function private.backup_copy() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_tables jsonb := '{}';
  v_rows jsonb;
  v_name text;
begin
  for v_name in
    select format('%I.%I', schemaname, tablename) from pg_catalog.pg_tables
    where schemaname = 'public' or (schemaname = 'private' and tablename in ('activity', 'emails')) order by 1
  loop
    execute format('select coalesce(jsonb_agg(to_jsonb(t)), ''[]'') from %s t', v_name) into v_rows;
    v_tables := v_tables || jsonb_build_object(v_name, v_rows);
  end loop;
  return jsonb_build_object('version', 1, 'made_at', now(),
    'accounts', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'email', email, 'email_confirmed_at', email_confirmed_at,
      'created_at', created_at, 'last_sign_in_at', last_sign_in_at, 'raw_user_meta_data', raw_user_meta_data) order by created_at), '[]') from auth.users),
    'tables', v_tables,
    -- The last numbers used, so an ID such as INV-00012 is never given twice.
    'numbers', (select coalesce(jsonb_object_agg(format('%I.%I', schemaname, sequencename), last_value), '{}') from pg_catalog.pg_sequences
      where schemaname in ('public', 'private') and last_value is not null));
end $$;

-- Starts tonight's backup, unless it was sent already. An email cut off along the way is tried again:
-- a second copy does no harm, a missing one does. One started by hand earlier that day does not take the
-- place of the one at 10:00 PM.
create function private.start_backup() returns void
language plpgsql security definer set search_path = '' as $$
declare v_key text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  insert into private.backups as b (key_hash) values (encode(sha256(convert_to(v_key, 'UTF8')), 'hex'))
  on conflict (day) do update set state = 'sending', attempts = case when b.state = 'sent' then 1 else b.attempts + 1 end,
      key_hash = excluded.key_hash, tried_at = now(), records = null
    where b.tried_at < now() - case when b.state = 'sent' then interval '2 hours' else interval '5 minutes' end;
  if not found then return; end if;
  perform net.http_post(url := 'https://YOUR-PROJECT.supabase.co/functions/v1/backup',
    body := jsonb_build_object('key', v_key), timeout_milliseconds := 20000);
end $$;

-- The backup function must show the key of the last 10 minutes. It works for one copy only.
create function public.claim_backup(p_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_day date;
  v_answer jsonb;
begin
  select day into v_day from private.backups
    where key_hash = encode(sha256(convert_to(p_key, 'UTF8')), 'hex') and state = 'sending' and records is null and tried_at > now() - interval '10 minutes'
    for update;
  if v_day is null then raise exception 'not_allowed' using errcode = '42501'; end if;
  -- One statement, so the Excel file and the copy hold the same moment.
  select jsonb_build_object('day', v_day, 'sheets', private.backup_sheets()::text, 'copy', private.backup_copy()::text) into v_answer;
  update private.backups set records = (select count(*) from jsonb_each((v_answer->>'copy')::jsonb->'tables') t, jsonb_array_elements(t.value)) where day = v_day;
  return v_answer;
end $$;

create function public.finish_backup(p_key text, p_sent boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_backup private.backups;
begin
  update private.backups set state = case when p_sent then 'sent' else 'failed' end, records = case when p_sent then records end
    where key_hash = encode(sha256(convert_to(p_key, 'UTF8')), 'hex') and state = 'sending' returning * into v_backup;
  if v_backup.day is null then raise exception 'not_allowed' using errcode = '42501'; end if;
  if not p_sent and v_backup.attempts = 1 then
    insert into private.activity (kind, actor, details) values ('backup_failed', 'The system', 'It tries again until 10:50 PM.');
  end if;
  return jsonb_build_object('status', 'ok');
end $$;

-- For Settings > Backup Data. late: it was turned on, but nothing was sent for more than a day.
create function public.automatic_backup() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_sent timestamptz;
begin
  perform private.require_superadmin();
  select max(tried_at) into v_sent from private.backups where state = 'sent';
  return jsonb_build_object('sent_at', v_sent,
    'late', case when v_sent is null then exists (select from private.backups where day < private.today()) else v_sent < now() - interval '26 hours' end);
end $$;

revoke all on function private.backup_sheets(), private.backup_copy(), private.start_backup() from public, anon, authenticated;
revoke all on function public.claim_backup(text), public.finish_backup(text, boolean), public.automatic_backup() from public, anon, authenticated;
-- These two give out everything, so they need Supabase's secret key and the key of that night.
grant execute on function public.claim_backup(text), public.finish_backup(text, boolean) to service_role;
grant execute on function public.automatic_backup() to authenticated;

-- 14:00 in UTC is 10:00 PM in the Philippines. The later runs do something only when the first did not work.
select cron.schedule('automatic-backup', '0,10,20,30,40,50 14 * * *', 'select private.start_backup()');

-- An empty activity log is an empty sheet. Without this, both backups stopped when the log was just cleared.
do $$
declare
  v_old text := '''Activity log'', ''rows'', v_rows)';
  v_whole text := pg_get_functiondef('private.backup_sheets()'::regprocedure);
begin
  if (length(v_whole) - length(replace(v_whole, v_old, ''))) / length(v_old) <> 1 then
    raise exception 'backup_sheets() is not the one this expects.';
  end if;
  execute replace(v_whole, v_old, '''Activity log'', ''rows'', coalesce(v_rows, ''[]''::json))');
end $$;
