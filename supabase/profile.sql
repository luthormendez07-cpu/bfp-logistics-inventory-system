-- BFP Logistics Database System: everyone edits their own details in Settings > Profile.
-- Run once, after names-and-copies.sql, in the Supabase SQL Editor.
-- These functions only ever touch the account of the person who is signed in. Access and
-- username can't be changed here, so nobody can give themselves more access.

-- Stops people who are signed out or still waiting for approval.
create function private.require_approved() returns uuid
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.profiles where id = (select auth.uid()) and access in ('user', 'admin', 'superadmin')) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  return auth.uid();
end $$;

-- Records that were made earlier keep the name the person had then.
create function public.update_my_profile(p_first text, p_middle text, p_surname text, p_position text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := private.require_approved();
  v_old public.profiles;
  v_new public.profiles;
  v_changes text;
begin
  select * into v_old from public.profiles where id = v_id for update;
  update public.profiles set
    first_name = private.tidy(p_first), middle_name = private.tidy(p_middle), surname = private.tidy(p_surname), position = p_position
  where id = v_id returning * into v_new;
  v_changes := concat_ws('. ',
    case when (v_old.first_name, v_old.middle_name, v_old.surname) is distinct from (v_new.first_name, v_new.middle_name, v_new.surname)
      then 'Name: ' || concat_ws(' ', v_old.first_name, v_old.middle_name, v_old.surname) || ' to ' || concat_ws(' ', v_new.first_name, v_new.middle_name, v_new.surname) end,
    case when v_old.position <> v_new.position then 'Position: ' || v_old.position || ' to ' || v_new.position end);
  if v_changes <> '' then perform private.log('account_edited', v_id, v_id, v_changes); end if;
end $$;

/* Changing the email. The new address counts only after its owner enters the emailed code.
   1. start_my_email: the person asks, with their password.
   2. make_email_code: only the accounts function can call it. It gives the code to email.
   3. confirm_my_email: checks the code and lets the accounts function change the email. */

-- The newest row of an account is the one that counts. The older ones are kept for a day, for the limits.
create table private.email_changes (
  id         uuid primary key default gen_random_uuid(),
  account_id uuid not null references auth.users (id) on delete cascade,
  email      text not null,
  code_hash  text,
  tries      int not null default 0,
  made_at    timestamptz not null default clock_timestamp()
);
create index on private.email_changes (account_id, made_at desc);

create function public.start_my_email(p_email text, p_password text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_id     uuid := private.require_approved();
  v_email  text := lower(trim(p_email));
  v_check  text;
  v_change uuid;
begin
  -- The same check as signing in, with the same limit of five wrong tries.
  v_check := public.check_sign_in((select username from public.profiles where id = v_id), p_password) ->> 'status';
  if v_check <> 'ok' then return jsonb_build_object('status', case v_check when 'locked' then 'locked' else 'wrong_password' end); end if;
  if v_email is null or char_length(v_email) > 190 or v_email !~ '^[^[:space:]@<>,;"]+@[^[:space:]@<>,;"]+\.[^[:space:]@<>,;"]+$' then
    return jsonb_build_object('status', 'email_bad');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('email_changes', 0));
  perform private.remove_unconfirmed();
  if exists (select 1 from auth.users where id = v_id and lower(email) = v_email) then return jsonb_build_object('status', 'same'); end if;
  if exists (select 1 from auth.users where lower(email) = v_email) then return jsonb_build_object('status', 'email_used'); end if;
  delete from private.email_changes where made_at < now() - interval '1 day';
  if exists (select 1 from private.email_changes where account_id = v_id and made_at > now() - interval '1 minute') then
    return jsonb_build_object('status', 'too_soon');
  end if;
  -- So nobody can fill a stranger's inbox.
  if (select count(*) from private.email_changes where account_id = v_id) >= 10
    or (select count(*) from private.email_changes where email = v_email) >= 5 then
    return jsonb_build_object('status', 'too_many');
  end if;
  insert into private.email_changes (account_id, email) values (v_id, v_email) returning id into v_change;
  return jsonb_build_object('status', 'ok', 'change', v_change);
end $$;

create function public.make_email_code(p_change uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_code   text := lpad((('x' || encode(extensions.gen_random_bytes(6), 'hex'))::bit(48)::bigint % 1000000)::text, 6, '0');
  v_change private.email_changes;
begin
  update private.email_changes set code_hash = extensions.crypt(v_code, extensions.gen_salt('bf', 8))
  where id = p_change and code_hash is null and made_at > now() - interval '1 minute' returning * into v_change;
  if v_change.id is null then raise exception 'not_found' using errcode = 'PT404'; end if;
  return jsonb_build_object('code', v_code, 'email', v_change.email,
    'first_name', (select first_name from public.profiles where id = v_change.account_id));
end $$;

create function public.confirm_my_email(p_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_id     uuid := private.require_approved();
  v_change private.email_changes;
begin
  -- Locked, so guesses sent at the same time are counted one by one.
  perform 1 from public.profiles where id = v_id for update;
  select * into v_change from private.email_changes where account_id = v_id order by made_at desc limit 1;
  if v_change.code_hash is null or v_change.tries >= 5 or v_change.made_at < now() - interval '1 hour' then
    return jsonb_build_object('status', 'code_old');
  end if;
  if extensions.crypt(coalesce(p_code, ''), v_change.code_hash) <> v_change.code_hash then
    update private.email_changes set tries = tries + 1 where id = v_change.id;
    return jsonb_build_object('status', case when v_change.tries >= 4 then 'code_old' else 'code_wrong' end);
  end if;
  delete from private.permits where account_id = v_id or made_at < now() - interval '5 minutes';
  insert into private.permits (made_by, account_id) values (v_id, v_id);
  return jsonb_build_object('status', 'ok', 'id', v_id, 'email', v_change.email);
end $$;

-- A code can't be used again once the email of the account has changed.
create function private.end_email_changes() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update private.email_changes set code_hash = null where account_id = new.id;
  return new;
end $$;
create trigger end_email_changes after update of email on auth.users
  for each row when (old.email is distinct from new.email) execute function private.end_email_changes();

comment on table private.permits is 'One-time permits. The accounts function may only change an email the database has just approved, for a Super admin or for the person who confirmed it with a code.';

revoke all on function private.require_approved(), private.end_email_changes() from public;
revoke all on function public.update_my_profile(text, text, text, text), public.start_my_email(text, text),
  public.make_email_code(uuid), public.confirm_my_email(text) from public, anon, authenticated;
grant execute on function public.update_my_profile(text, text, text, text), public.start_my_email(text, text),
  public.confirm_my_email(text) to authenticated;
grant execute on function public.make_email_code(uuid) to service_role;
