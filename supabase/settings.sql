-- BFP Logistics Database System: the Super admin's Settings page.
-- Run once, after setup.sql, in the Supabase SQL Editor.
-- Every function here checks in the database that the caller is a Super admin,
-- so nothing depends on what the website shows or hides.

-- The activity log. It is in the private schema, so the website can only read it
-- through list_activity() and can never change it. Names are copied into it, so
-- the log still makes sense after an account is deleted.
create table private.activity (
  id       bigint generated always as identity primary key,
  at       timestamptz not null default now(),
  kind     text not null check (kind in ('signed_in', 'locked', 'registered', 'password_changed', 'account_created', 'account_edited', 'account_deleted', 'backup')),
  actor_id uuid,
  actor    text not null,
  about_id uuid,
  about    text,
  details  text
);
create index on private.activity (kind, id desc);

-- One-time permits. The accounts function holds Supabase's secret key, but it can
-- only make an account the database has just approved for a Super admin.
create table private.permits (
  token      uuid primary key default gen_random_uuid(),
  made_by    uuid not null,
  made_at    timestamptz not null default now(),
  access     text check (access in ('user', 'admin')),
  account_id uuid
);

create function private.name_of(p_id uuid) returns text
language sql stable set search_path = '' as $$
  select case when access = 'superadmin' then username else first_name || ' ' || surname || ' (' || username || ')' end
  from public.profiles where id = p_id;
$$;

create function private.log(p_kind text, p_actor uuid, p_about uuid default null, p_details text default null) returns void
language sql security definer set search_path = '' as $$
  insert into private.activity (kind, actor_id, actor, about_id, about, details)
  values (p_kind, p_actor, coalesce(private.name_of(p_actor), 'Unknown'), p_about, private.name_of(p_about), p_details);
$$;

-- Stops anyone who is not a Super admin at this moment.
create function private.require_superadmin() returns uuid
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.profiles where id = (select auth.uid()) and access = 'superadmin') then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  return auth.uid();
end $$;

-- Super admin accounts cannot be edited or deleted from the website, so nobody
-- can lock the station out by mistake.
create function private.require_account(p_id uuid) returns public.profiles
language plpgsql security definer set search_path = '' as $$
declare v public.profiles;
begin
  select * into v from public.profiles where id = p_id and access <> 'superadmin' for update;
  if v.id is null then
    raise exception 'not_found' using errcode = 'PT404';
  end if;
  return v;
end $$;

/* Accounts */

create function public.list_accounts() returns table (
  id uuid, first_name text, middle_name text, surname text, "position" text, username text, access text,
  email text, confirmed boolean, created_at timestamptz, last_sign_in_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_superadmin();
  return query
    select p.id, p.first_name, p.middle_name, p.surname, p.position, p.username, p.access,
           u.email::text, u.email_confirmed_at is not null, p.created_at, u.last_sign_in_at
    from public.profiles p join auth.users u on u.id = p.id
    order by array_position(array['superadmin', 'admin', 'user'], p.access), lower(p.first_name), lower(p.surname), p.id;
end $$;

create function public.start_account(p_access text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := private.require_superadmin(); v_token uuid;
begin
  perform private.remove_unconfirmed();
  if private.registration_full() then return jsonb_build_object('status', 'full'); end if;
  delete from private.permits where made_at < now() - interval '5 minutes';
  insert into private.permits (made_by, access) values (v_actor, p_access) returning token into v_token;
  return jsonb_build_object('status', 'ok', 'permit', v_token);
end $$;

create function public.start_email_change(p_id uuid, p_email text) returns text
language plpgsql security definer set search_path = '' as $$
declare v_actor uuid := private.require_superadmin();
begin
  perform private.require_account(p_id);
  if exists (select 1 from auth.users where lower(email) = lower(trim(p_email)) and id <> p_id) then return 'email_used'; end if;
  delete from private.permits where account_id = p_id or made_at < now() - interval '5 minutes';
  insert into private.permits (made_by, account_id) values (v_actor, p_id);
  return 'ok';
end $$;

create function public.update_account(p_id uuid, p_first text, p_middle text, p_surname text, p_position text, p_access text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := private.require_superadmin();
  v_old public.profiles := private.require_account(p_id);
  v_new public.profiles;
  v_changes text;
begin
  if p_access is null or p_access not in ('user', 'admin') then
    raise exception 'bad_access' using errcode = '22023';
  end if;
  update public.profiles set
    first_name = trim(p_first), middle_name = nullif(trim(p_middle), ''), surname = trim(p_surname),
    position = p_position, access = p_access
  where id = p_id returning * into v_new;
  v_changes := concat_ws('. ',
    case when (v_old.first_name, v_old.middle_name, v_old.surname) is distinct from (v_new.first_name, v_new.middle_name, v_new.surname)
      then 'Name: ' || concat_ws(' ', v_old.first_name, v_old.middle_name, v_old.surname) || ' to ' || concat_ws(' ', v_new.first_name, v_new.middle_name, v_new.surname) end,
    case when v_old.position <> v_new.position then 'Position: ' || v_old.position || ' to ' || v_new.position end,
    case when v_old.access <> v_new.access then 'Access: ' || initcap(v_old.access) || ' to ' || initcap(v_new.access) end);
  if v_changes <> '' then perform private.log('account_edited', v_actor, p_id, v_changes); end if;
end $$;

create function public.delete_account(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := private.require_superadmin();
  v_old public.profiles := private.require_account(p_id);
begin
  perform private.log('account_deleted', v_actor, p_id, 'Access was ' || initcap(v_old.access));
  delete from auth.users where id = p_id;
end $$;

-- The same as in setup.sql, but an account made with a permit gets the access the
-- Super admin chose. Everyone who registers still gets 'user'.
create or replace function private.add_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_permit private.permits;
begin
  -- One registration at a time, so two people cannot take the last place or the same username.
  perform pg_advisory_xact_lock(hashtextextended('registration', 0));
  perform private.remove_unconfirmed();
  if private.registration_full() then
    raise exception 'registration_full';
  end if;
  if new.raw_user_meta_data ? 'permit' then
    delete from private.permits
    where token::text = new.raw_user_meta_data ->> 'permit' and access is not null and made_at > now() - interval '5 minutes'
    returning * into v_permit;
  end if;
  insert into public.profiles (id, first_name, middle_name, surname, position, username, access)
  values (
    new.id,
    trim(new.raw_user_meta_data ->> 'first_name'),
    nullif(trim(new.raw_user_meta_data ->> 'middle_name'), ''),
    trim(new.raw_user_meta_data ->> 'surname'),
    trim(new.raw_user_meta_data ->> 'position'),
    private.next_username(new.raw_user_meta_data ->> 'first_name', new.raw_user_meta_data ->> 'middle_name', new.raw_user_meta_data ->> 'surname'),
    coalesce(v_permit.access, 'user')
  );
  if v_permit.token is not null then
    perform private.log('account_created', v_permit.made_by, new.id, 'Access: ' || initcap(v_permit.access));
  end if;
  return new;
end $$;

/* Activity log */

-- Records what happens to sign-ins. If the log itself has a problem, people can
-- still sign in, and the problem shows in Supabase's own logs.
create function private.log_sign_in_changes() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_by uuid;
begin
  if old.email_confirmed_at is null and new.email_confirmed_at is not null
     and not exists (select 1 from private.activity where kind = 'account_created' and about_id = new.id) then
    perform private.log('registered', new.id);
  end if;
  if new.last_sign_in_at is distinct from old.last_sign_in_at and new.last_sign_in_at is not null then
    perform private.log('signed_in', new.id);
  end if;
  if new.encrypted_password is distinct from old.encrypted_password then
    perform private.log('password_changed', new.id);
  end if;
  if new.email is distinct from old.email then
    delete from private.permits where account_id = new.id returning made_by into v_by;
    perform private.log('account_edited', coalesce(v_by, new.id), new.id, 'Email: ' || coalesce(old.email, 'none') || ' to ' || coalesce(new.email, 'none'));
  end if;
  return new;
exception when others then
  raise warning 'activity log: %', sqlerrm;
  return new;
end $$;
create trigger log_sign_in_changes after update of email, encrypted_password, email_confirmed_at, last_sign_in_at on auth.users
  for each row execute function private.log_sign_in_changes();

-- Five wrong passwords lock a username for 15 minutes (check_sign_in in setup.sql).
create function private.log_lock() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  select id into v_id from public.profiles where lower(username) = new.username;
  if v_id is not null and (select count(*) from private.failed_sign_ins
      where username = new.username and attempted_at > now() - interval '15 minutes') = 5 then
    perform private.log('locked', v_id);
  end if;
  return new;
end $$;
create trigger log_lock after insert on private.failed_sign_ins
  for each row execute function private.log_lock();

-- Newest first, 50 at a time. p_before is the last id already shown.
create function public.list_activity(p_kinds text[] default null, p_before bigint default null)
returns table (id bigint, at timestamptz, kind text, actor text, about text, details text)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_superadmin();
  return query
    select a.id, a.at, a.kind, a.actor, a.about, a.details from private.activity a
    where (p_kinds is null or a.kind = any (p_kinds)) and (p_before is null or a.id < p_before)
    order by a.id desc limit 50;
end $$;

/* Backup */

-- Everything the website stores, without passwords. Tables added to the public
-- schema later are included by themselves. Times are Philippine time.
create function public.make_backup() returns json
language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := private.require_superadmin();
  v_sheets json[];
  v_rows json;
  v_table text;
begin
  perform private.log('backup', v_actor);
  select json_agg(t) into v_rows from (
    select p.username, p.first_name, p.middle_name, p.surname, p.position, p.access, u.email,
      to_char(p.created_at at time zone 'Asia/Manila', 'YYYY-MM-DD HH24:MI:SS') as created,
      to_char(u.last_sign_in_at at time zone 'Asia/Manila', 'YYYY-MM-DD HH24:MI:SS') as last_sign_in, p.id
    from public.profiles p join auth.users u on u.id = p.id order by p.created_at) t;
  v_sheets := array[json_build_object('name', 'Accounts', 'rows', v_rows)];
  select json_agg(t) into v_rows from (
    select to_char(at at time zone 'Asia/Manila', 'YYYY-MM-DD HH24:MI:SS') as time, kind as activity, actor as done_by, about as account, details
    from private.activity order by id desc) t;
  v_sheets := v_sheets || json_build_object('name', 'Activity log', 'rows', v_rows);
  for v_table in select tablename from pg_catalog.pg_tables where schemaname = 'public' and tablename <> 'profiles' order by tablename loop
    execute format('select json_agg(t) from public.%I t', v_table) into v_rows;
    v_sheets := v_sheets || json_build_object('name', v_table, 'rows', coalesce(v_rows, '[]'::json));
  end loop;
  return array_to_json(v_sheets);
end $$;

revoke all on all functions in schema private from public;
revoke all on function public.list_accounts(), public.start_account(text), public.start_email_change(uuid, text),
  public.update_account(uuid, text, text, text, text, text), public.delete_account(uuid),
  public.list_activity(text[], bigint), public.make_backup() from public, anon;
grant execute on function public.list_accounts(), public.start_account(text), public.start_email_change(uuid, text),
  public.update_account(uuid, text, text, text, text, text), public.delete_account(uuid),
  public.list_activity(text[], bigint), public.make_backup() to authenticated;
