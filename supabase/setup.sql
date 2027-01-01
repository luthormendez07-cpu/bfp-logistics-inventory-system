-- BFP Logistics Database System: sign in and registration.
-- Paste all of this into the Supabase SQL Editor and press Run, once.

-- Sign in has to look up accounts in Supabase Auth. Stop now if it could not.
do $$ begin
  if not (select rolsuper or rolbypassrls from pg_roles where rolname = current_user) then
    raise exception 'Run this in the Supabase SQL Editor as the postgres role. Role % cannot read the accounts.', current_user;
  end if;
end $$;

create extension if not exists pgcrypto with schema extensions;

-- One row per person. Supabase Auth keeps the email and the password.
create table public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  first_name  text not null check (char_length(first_name) between 1 and 60),
  middle_name text check (char_length(middle_name) <= 60),
  surname     text not null check (char_length(surname) between 1 and 60),
  -- Keep this list the same as the choices in register.html.
  position    text not null check ("position" in (
    'Fire Officer I',
    'Fire Officer II',
    'Fire Officer III',
    'Senior Fire Officer I',
    'Senior Fire Officer II',
    'Senior Fire Officer III',
    'Senior Fire Officer IV',
    'Fire Inspector – Senior Inspector',
    'Fire Chief Inspector – Superintendent',
    'Fire Senior Superintendent',
    'Fire Chief Superintendent – Director'
  )),
  username    text not null check (username ~ '^\S{1,50}$'),
  access      text not null default 'user' check (access in ('user', 'admin', 'superadmin')),
  created_at  timestamptz not null default now()
);
create unique index profiles_username on public.profiles (lower(username));
comment on column public.profiles.position is 'Position or role at the station. A record only, it never changes access.';
comment on column public.profiles.access is 'Decides which dashboard opens. Only changed from inside Supabase.';

-- People can read their own row. Nobody can change a row from the website.
alter table public.profiles enable row level security;
revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
create policy "People read their own profile" on public.profiles
  for select to authenticated using ((select auth.uid()) = id);

-- A schema the website cannot reach.
create schema private;
revoke all on schema private from public;
create table private.failed_sign_ins (
  username     text not null,
  attempted_at timestamptz not null default now()
);
create index on private.failed_sign_ins (username, attempted_at);

-- At most 35 accounts. The Super admin does not count.
create function private.registration_full() returns boolean
language sql stable set search_path = '' as $$
  select count(*) >= 35 from public.profiles where access <> 'superadmin';
$$;
revoke all on function private.registration_full() from public;

-- Makes a username: "tfs" and the first letter of each name, such as tfsjmrs for
-- Juan Miguel Reyes Santos. Accents are dropped, so Ñ gives n. When it is
-- taken, a number is added: tfsjmrs2, tfsjmrs3 and so on.
create function private.next_username(p_first text, p_middle text, p_surname text) returns text
language plpgsql stable set search_path = '' as $$
declare
  v_base text;
  v_name text;
  v_number int := 1;
begin
  select 'tfs' || left(coalesce(string_agg(substring(lower(normalize(word, NFD)) from '[a-z]'), '' order by place), ''), 40)
  into v_base
  from regexp_split_to_table(left(concat_ws(' ', p_first, p_middle, p_surname), 200), '[[:space:]-]+') with ordinality as names (word, place);
  v_name := v_base;
  while exists (select 1 from public.profiles where lower(username) = v_name) loop
    v_number := v_number + 1;
    v_name := v_base || v_number;
  end loop;
  return v_name;
end $$;
revoke all on function private.next_username(text, text, text) from public;

-- Registrations that never confirm their email give their place, username and
-- email back after an hour, when the emailed code stops working.
create function private.remove_unconfirmed() returns void
language sql security definer set search_path = '' as $$
  delete from auth.users
  where email_confirmed_at is null and last_sign_in_at is null
    and greatest(created_at, confirmation_sent_at, recovery_sent_at) < now() - interval '1 hour';
$$;
revoke all on function private.remove_unconfirmed() from public;

-- Adds the profile when an account is created. The username is always made here and
-- access is always 'user', whatever the website sends.
create function private.add_profile() returns trigger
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
    'user'
  );
  return new;
end $$;
revoke all on function private.add_profile() from public;
create trigger add_profile after insert on auth.users
  for each row execute function private.add_profile();

create function public.registration_open() returns boolean
language plpgsql volatile security definer set search_path = '' as $$
begin
  perform private.remove_unconfirmed();
  return not private.registration_full();
end $$;

-- Lets the registration page show the username before the account is created.
create function public.suggest_username(p_first text, p_middle text, p_surname text) returns text
language sql stable security definer set search_path = '' as $$
  select private.next_username(p_first, p_middle, p_surname);
$$;

-- Turns a username into the email Supabase Auth needs, but only when the
-- password is right. Five wrong tries lock that username for 15 minutes.
create function public.check_sign_in(p_username text, p_password text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_name  text := lower(left(trim(coalesce(p_username, '')), 50));
  v_email text;
  v_hash  text;
begin
  perform pg_advisory_xact_lock(hashtextextended('sign_in:' || v_name, 0));
  delete from private.failed_sign_ins where attempted_at < now() - interval '1 day';

  if (select count(*) from private.failed_sign_ins
      where username = v_name and attempted_at > now() - interval '15 minutes') >= 5 then
    return jsonb_build_object('status', 'locked');
  end if;

  select u.email, u.encrypted_password into v_email, v_hash
  from public.profiles p join auth.users u on u.id = p.id
  where lower(p.username) = v_name;

  -- Unknown usernames do the same work, so timing does not reveal them.
  if v_hash is null or v_hash = '' then
    perform extensions.crypt(coalesce(p_password, ''), extensions.gen_salt('bf', 10));
  elsif extensions.crypt(coalesce(p_password, ''), v_hash) = v_hash then
    delete from private.failed_sign_ins where username = v_name;
    return jsonb_build_object('status', 'ok', 'email', v_email);
  end if;

  insert into private.failed_sign_ins (username) values (v_name);
  return jsonb_build_object('status', 'wrong');
end $$;

revoke all on function public.registration_open(), public.suggest_username(text, text, text), public.check_sign_in(text, text) from public;
grant execute on function public.registration_open(), public.suggest_username(text, text, text), public.check_sign_in(text, text) to anon, authenticated;

-- A new password ends the 15 minute lock, so a reset works right away.
create function private.clear_failed_sign_ins() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from private.failed_sign_ins f using public.profiles p
  where p.id = new.id and f.username = lower(p.username);
  return new;
end $$;
revoke all on function private.clear_failed_sign_ins() from public;
create trigger clear_failed_sign_ins after update of encrypted_password on auth.users
  for each row when (old.encrypted_password is distinct from new.encrypted_password)
  execute function private.clear_failed_sign_ins();

-- New tables and functions start closed to the website. Each one needs its own
-- grant and its own row level security policies.
alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public revoke execute on functions from anon, authenticated;
