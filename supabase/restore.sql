-- BFP Logistics Database System: puts a backup back.
-- Only for a NEW, EMPTY Supabase project, never for the one in use. It refuses when there is any account or record.
-- 1. Set the new project up with SETUP.md ("Set up Supabase"), but do not register anyone yet.
-- 2. Run this file in its SQL Editor.
-- 3. Open the .sql file from the backup email, paste all of it in the SQL Editor, and run it.
-- Passwords are not in a backup. Everyone, the Super admin too, sets a new one with "Forgot password".

create or replace function private.restore_backup(p_copy jsonb) returns text
language plpgsql set search_path = '' as $$
declare
  v_name text;
  v_rows jsonb;
  v_columns text;
  v_unknown text;
  v_count bigint;
  v_total bigint := 0;
begin
  if (p_copy->>'version') is distinct from '1' then raise exception 'This is not a backup this file can read.'; end if;
  if exists (select from auth.users) or exists (select from public.items) or exists (select from public.requests) then
    raise exception 'This project already has accounts or records, so nothing was changed. Use a new, empty project.';
  end if;
  -- Nothing may react to the rows, such as making usernames, checking the 35 places or sending emails.
  execute 'set local session_replication_role = replica';

  -- A random password nobody knows, until the person sets a new one.
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, last_sign_in_at,
    raw_app_meta_data, raw_user_meta_data, confirmation_token, recovery_token, email_change_token_new, email_change)
  select '00000000-0000-0000-0000-000000000000', id, 'authenticated', 'authenticated', email,
    extensions.crypt(encode(extensions.gen_random_bytes(32), 'hex'), extensions.gen_salt('bf', 10)), email_confirmed_at, created_at, now(), last_sign_in_at,
    '{"provider": "email", "providers": ["email"]}', coalesce(raw_user_meta_data, '{}'), '', '', '', ''
  from jsonb_to_recordset(p_copy->'accounts') as a (id uuid, email text, email_confirmed_at timestamptz, created_at timestamptz, last_sign_in_at timestamptz, raw_user_meta_data jsonb);
  insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  select id::text, id, jsonb_build_object('sub', id, 'email', email, 'email_verified', email_confirmed_at is not null, 'phone_verified', false), 'email', last_sign_in_at, created_at, now()
  from auth.users;

  for v_name, v_rows in select * from jsonb_each(p_copy->'tables') loop
    if v_name !~ '^(public|private)\.[a-z_]+$' or to_regclass(v_name) is null then raise exception 'The table % is missing. Set the project up first.', v_name; end if;
    execute format('delete from %s', v_name); -- The categories that the setup made.
    continue when v_rows = '[]';
    -- Worked out by the database: left out. Added after this backup was made: they get their usual value.
    select string_agg(format('%I', a.attname), ', ') filter (where a.attgenerated = ''), string_agg(k, ', ') filter (where a.attname is null)
      into v_columns, v_unknown
      from jsonb_object_keys(v_rows->0) k left join pg_catalog.pg_attribute a on a.attrelid = to_regclass(v_name) and a.attname = k and a.attnum > 0 and not a.attisdropped;
    if v_unknown is not null then raise exception 'The table % has no place for: %', v_name, v_unknown; end if;
    execute format('insert into %1$s (%2$s) overriding system value select %2$s from jsonb_populate_recordset(null::%1$s, $1)', v_name, v_columns) using v_rows;
    get diagnostics v_count = row_count;
    if v_count <> jsonb_array_length(v_rows) then raise exception 'Not every row of % was put back.', v_name; end if;
    v_total := v_total + v_count;
  end loop;
  perform setval(key::regclass, value::bigint) from jsonb_each_text(p_copy->'numbers') where to_regclass(key) is not null;
  return format('Done: %s accounts and %s records are back, as they were on %s.', jsonb_array_length(p_copy->'accounts'), v_total,
    to_char((p_copy->>'made_at')::timestamptz at time zone 'Asia/Manila', 'FMMonth FMDD, YYYY FMHH12:MI AM'));
end $$;
revoke all on function private.restore_backup(jsonb) from public, anon, authenticated;
