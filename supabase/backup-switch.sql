-- BFP Logistics Database System: the switch for the automatic backup, in Settings > Backup Data.
-- Run once, after backups.sql, in the Supabase SQL Editor.
-- On: a backup is emailed every night. Off: nothing is emailed, and the Super admin downloads backups by hand.
-- Only the Super admin can change it, and the activity log says who did and when.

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
    (select string_agg(quote_literal(k), ', ') from unnest(v_kinds || array['backup_on', 'backup_off']) k));
end $$;

-- Always exactly one row.
create table private.backup_switch (
  only_one   boolean primary key default true check (only_one),
  is_on      boolean not null default true,
  changed_at timestamptz not null default now()
);
insert into private.backup_switch default values;
alter table private.backup_switch enable row level security;
revoke all on private.backup_switch from public, anon, authenticated;

create function public.set_automatic_backup(p_on boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := private.require_superadmin();
begin
  if p_on is null then raise exception 'on_or_off' using errcode = '22004'; end if;
  update private.backup_switch set is_on = p_on, changed_at = now() where is_on <> p_on;
  if found then perform private.log(case when p_on then 'backup_on' else 'backup_off' end, v_actor); end if;
end $$;
revoke all on function public.set_automatic_backup(boolean) from public, anon, authenticated;
grant execute on function public.set_automatic_backup(boolean) to authenticated;

-- The same as in backups.sql, and it stops when the switch is off.
create or replace function private.start_backup() returns void
language plpgsql security definer set search_path = '' as $$
declare v_key text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  if not (select is_on from private.backup_switch) then return; end if;
  insert into private.backups as b (key_hash) values (encode(sha256(convert_to(v_key, 'UTF8')), 'hex'))
  on conflict (day) do update set state = 'sending', attempts = case when b.state = 'sent' then 1 else b.attempts + 1 end,
      key_hash = excluded.key_hash, tried_at = now(), records = null
    where b.tried_at < now() - case when b.state = 'sent' then interval '2 hours' else interval '5 minutes' end;
  if not found then return; end if;
  perform net.http_post(url := 'https://YOUR-PROJECT.supabase.co/functions/v1/backup',
    body := jsonb_build_object('key', v_key), timeout_milliseconds := 20000);
end $$;

-- late: it is on, and nothing was sent for more than a day since it was turned on.
create or replace function public.automatic_backup() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_sent timestamptz;
  v_switch private.backup_switch;
begin
  perform private.require_superadmin();
  select max(tried_at) into v_sent from private.backups where state = 'sent';
  select * into v_switch from private.backup_switch;
  return jsonb_build_object('on', v_switch.is_on, 'sent_at', v_sent,
    'late', v_switch.is_on and greatest(v_sent, v_switch.changed_at) < now() - interval '26 hours');
end $$;
