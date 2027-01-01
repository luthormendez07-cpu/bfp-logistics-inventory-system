-- BFP Logistics Database System: the Super admin approves everyone who registers.
-- Run once, after settings.sql, in the Supabase SQL Editor.
-- A new registration has the access 'waiting', which opens nothing. Rules for new
-- tables must name the access they allow, such as 'user', so waiting people stay out.

alter table public.profiles drop constraint profiles_access_check;
alter table public.profiles add constraint profiles_access_check check (access in ('waiting', 'user', 'admin', 'superadmin'));
alter table public.profiles alter column access set default 'waiting';
comment on column public.profiles.access is 'Decides which dashboard opens. waiting: not approved yet, opens nothing.';

alter table private.activity drop constraint activity_kind_check;
alter table private.activity add constraint activity_kind_check check (kind in (
  'signed_in', 'locked', 'registered', 'password_changed', 'account_created', 'account_edited', 'account_deleted', 'backup',
  'account_approved', 'account_rejected', 'made_admin', 'made_user'));

-- The same as in setup.sql, but people who register now wait for approval.
-- Waiting people count toward the 35.
create or replace function private.add_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- One registration at a time, so two people cannot take the last place or the same username.
  perform pg_advisory_xact_lock(hashtextextended('registration', 0));
  perform private.remove_unconfirmed();
  if private.registration_full() then
    raise exception 'registration_full';
  end if;
  insert into public.profiles (id, first_name, middle_name, surname, position, username, access)
  values (
    new.id,
    trim(new.raw_user_meta_data ->> 'first_name'),
    nullif(trim(new.raw_user_meta_data ->> 'middle_name'), ''),
    trim(new.raw_user_meta_data ->> 'surname'),
    trim(new.raw_user_meta_data ->> 'position'),
    private.next_username(new.raw_user_meta_data ->> 'first_name', new.raw_user_meta_data ->> 'middle_name', new.raw_user_meta_data ->> 'surname'),
    'waiting'
  );
  return new;
end $$;

-- The same as in setup.sql, but a waiting person with the right password is told to
-- wait. Someone who has not confirmed their email yet is told that first.
create or replace function public.check_sign_in(p_username text, p_password text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_name    text := lower(left(trim(coalesce(p_username, '')), 50));
  v_email   text;
  v_hash    text;
  v_waiting boolean;
begin
  perform pg_advisory_xact_lock(hashtextextended('sign_in:' || v_name, 0));
  delete from private.failed_sign_ins where attempted_at < now() - interval '1 day';

  if (select count(*) from private.failed_sign_ins
      where username = v_name and attempted_at > now() - interval '15 minutes') >= 5 then
    return jsonb_build_object('status', 'locked');
  end if;

  select u.email, u.encrypted_password, p.access = 'waiting' and u.email_confirmed_at is not null into v_email, v_hash, v_waiting
  from public.profiles p join auth.users u on u.id = p.id
  where lower(p.username) = v_name;

  -- Unknown usernames do the same work, so timing does not reveal them.
  if v_hash is null or v_hash = '' then
    perform extensions.crypt(coalesce(p_password, ''), extensions.gen_salt('bf', 10));
  elsif extensions.crypt(coalesce(p_password, ''), v_hash) = v_hash then
    delete from private.failed_sign_ins where username = v_name;
    if v_waiting then return jsonb_build_object('status', 'waiting'); end if;
    return jsonb_build_object('status', 'ok', 'email', v_email);
  end if;

  insert into private.failed_sign_ins (username) values (v_name);
  return jsonb_build_object('status', 'wrong');
end $$;

-- The same as in settings.sql, but confirming the email is not logged as a sign-in
-- while the person still waits.
create or replace function private.log_sign_in_changes() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_by uuid;
begin
  if old.email_confirmed_at is null and new.email_confirmed_at is not null then
    perform private.log('registered', new.id);
  end if;
  if new.last_sign_in_at is distinct from old.last_sign_in_at and new.last_sign_in_at is not null
     and exists (select 1 from public.profiles where id = new.id and access <> 'waiting') then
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

-- The same as in settings.sql, with waiting people first.
create or replace function public.list_accounts() returns table (
  id uuid, first_name text, middle_name text, surname text, "position" text, username text, access text,
  email text, confirmed boolean, created_at timestamptz, last_sign_in_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_superadmin();
  return query
    select p.id, p.first_name, p.middle_name, p.surname, p.position, p.username, p.access,
           u.email::text, u.email_confirmed_at is not null, p.created_at, u.last_sign_in_at
    from public.profiles p join auth.users u on u.id = p.id
    order by array_position(array['waiting', 'superadmin', 'admin', 'user'], p.access), lower(p.first_name), lower(p.surname), p.id;
end $$;

-- Approves a waiting person as a User, makes a User an Admin, or an Admin a User.
create function public.set_access(p_id uuid, p_access text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := private.require_superadmin();
  v_old public.profiles := private.require_account(p_id);
begin
  if p_access is null or p_access not in ('user', 'admin') or (v_old.access = 'waiting' and p_access <> 'user') then
    raise exception 'bad_access' using errcode = '22023';
  end if;
  if v_old.access = p_access then return; end if;
  if v_old.access = 'waiting' and not exists (select 1 from auth.users where id = p_id and email_confirmed_at is not null) then
    raise exception 'not_confirmed' using errcode = '22023';
  end if;
  update public.profiles set access = p_access where id = p_id;
  perform private.log(case when v_old.access = 'waiting' then 'account_approved' else 'made_' || p_access end, v_actor, p_id);
end $$;

-- Deletes an account, or rejects a registration that is still waiting.
create or replace function public.delete_account(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := private.require_superadmin();
  v_old public.profiles := private.require_account(p_id);
begin
  if v_old.access = 'waiting' then
    perform private.log('account_rejected', v_actor, p_id);
  else
    perform private.log('account_deleted', v_actor, p_id, 'Access was ' || initcap(v_old.access));
  end if;
  delete from auth.users where id = p_id;
end $$;

-- Editing no longer changes access. set_access() is the only way to do that.
drop function public.update_account(uuid, text, text, text, text, text);
create function public.update_account(p_id uuid, p_first text, p_middle text, p_surname text, p_position text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := private.require_superadmin();
  v_old public.profiles := private.require_account(p_id);
  v_new public.profiles;
  v_changes text;
begin
  update public.profiles set
    first_name = trim(p_first), middle_name = nullif(trim(p_middle), ''), surname = trim(p_surname), position = p_position
  where id = p_id returning * into v_new;
  v_changes := concat_ws('. ',
    case when (v_old.first_name, v_old.middle_name, v_old.surname) is distinct from (v_new.first_name, v_new.middle_name, v_new.surname)
      then 'Name: ' || concat_ws(' ', v_old.first_name, v_old.middle_name, v_old.surname) || ' to ' || concat_ws(' ', v_new.first_name, v_new.middle_name, v_new.surname) end,
    case when v_old.position <> v_new.position then 'Position: ' || v_old.position || ' to ' || v_new.position end);
  if v_changes <> '' then perform private.log('account_edited', v_actor, p_id, v_changes); end if;
end $$;

revoke all on function public.set_access(uuid, text), public.update_account(uuid, text, text, text, text) from public, anon;
grant execute on function public.set_access(uuid, text), public.update_account(uuid, text, text, text, text) to authenticated;
-- Accounts are only made by registering, so nothing can add one another way.
drop function public.start_account(text);
delete from private.permits;
alter table private.permits drop column access;
alter table private.permits alter column account_id set not null;
comment on table private.permits is 'One-time permits. The accounts function may only change an email the database has just approved for a Super admin.';

