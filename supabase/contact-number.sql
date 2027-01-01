-- BFP Logistics Database System: the contact number belongs to the account.
-- Run once, after security.sql, in the Supabase SQL Editor.
-- Registration asks for it, everyone can change their own in Settings > Profile, and a User's request
-- takes it from there. Accounts from before this have none: the first request a User sends asks for it
-- once, and saves it to their account. Nobody but the person can read it from the profiles table.

alter table public.profiles add column contact_number text
  constraint profile_contact_number check (contact_number ~ '^09[0-9]{2}-[0-9]{3}-[0-9]{4}$');
comment on column public.profiles.contact_number is 'Such as 0917-123-4567. Empty for accounts from before it was asked, until the person fills it in.';

-- The same as in approval.sql, with the contact number.
create or replace function private.add_profile() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- One registration at a time, so two people cannot take the last place or the same username.
  perform pg_advisory_xact_lock(hashtextextended('registration', 0));
  perform private.remove_unconfirmed();
  if private.registration_full() then
    raise exception 'registration_full';
  end if;
  insert into public.profiles (id, first_name, middle_name, surname, position, contact_number, username, access)
  values (
    new.id,
    trim(new.raw_user_meta_data ->> 'first_name'),
    nullif(trim(new.raw_user_meta_data ->> 'middle_name'), ''),
    trim(new.raw_user_meta_data ->> 'surname'),
    trim(new.raw_user_meta_data ->> 'position'),
    private.mobile(new.raw_user_meta_data ->> 'contact_number'),
    private.next_username(new.raw_user_meta_data ->> 'first_name', new.raw_user_meta_data ->> 'middle_name', new.raw_user_meta_data ->> 'surname'),
    'waiting'
  );
  return new;
end $$;

-- The same as in profile.sql, with the contact number. An older copy of the website leaves it out, and
-- then it stays as it was. The activity log says that it changed, not what it is.
drop function public.update_my_profile(text, text, text, text);
create function public.update_my_profile(p_first text, p_middle text, p_surname text, p_position text, p_contact text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := private.require_approved();
  v_old public.profiles;
  v_new public.profiles;
  v_changes text;
begin
  select * into v_old from public.profiles where id = v_id for update;
  update public.profiles set
    first_name = private.tidy(p_first), middle_name = private.tidy(p_middle), surname = private.tidy(p_surname), position = p_position,
    contact_number = coalesce(private.mobile(p_contact), contact_number)
  where id = v_id returning * into v_new;
  v_changes := concat_ws('. ',
    case when (v_old.first_name, v_old.middle_name, v_old.surname) is distinct from (v_new.first_name, v_new.middle_name, v_new.surname)
      then 'Name: ' || concat_ws(' ', v_old.first_name, v_old.middle_name, v_old.surname) || ' to ' || concat_ws(' ', v_new.first_name, v_new.middle_name, v_new.surname) end,
    case when v_old.position <> v_new.position then 'Position: ' || v_old.position || ' to ' || v_new.position end,
    case when v_old.contact_number is distinct from v_new.contact_number then 'Contact number changed' end);
  if v_changes <> '' then perform private.log('account_edited', v_id, v_id, v_changes); end if;
end $$;
revoke all on function public.update_my_profile(text, text, text, text, text) from public, anon;
grant execute on function public.update_my_profile(text, text, text, text, text) to authenticated;

-- The same as in account-details.sql, with the contact number of the account too.
create or replace function public.store_request(p_request uuid, p_first text, p_middle text, p_surname text, p_contact text, p_email text,
  p_item text, p_quantity integer, p_unit text, p_purpose text, p_return_date date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_editor boolean := private.is_editor();
  v_me public.profiles;
  v_new public.requests;
begin
  perform pg_advisory_xact_lock(hashtextextended('items', 0));
  -- The same form sent twice counts once.
  select * into v_new from public.requests where request = p_request;
  -- A User never gets the details of what someone else stored.
  if v_new.id is not null and not v_editor and v_new.requested_by is distinct from auth.uid() then
    raise exception 'not_found' using errcode = 'PT404';
  end if;
  if v_new.id is null then
    if p_return_date is null or not private.good_date(p_return_date) then return jsonb_build_object('status', 'bad_date'); end if;
    if not v_editor then
      if (select count(*) from public.requests where requested_by = auth.uid() and requested_at > now() - interval '1 day') >= 20 then
        return jsonb_build_object('status', 'too_many');
      end if;
      -- Whatever was sent, so a User can't ask in the name of someone else, or have the station email them.
      select email into p_email from auth.users where id = auth.uid();
      select * into v_me from public.profiles where id = auth.uid() for update;
      -- An account without a contact number gets the one that was typed, once. After that it is only changed in Profile.
      if v_me.contact_number is null then
        if p_contact is null then return jsonb_build_object('status', 'no_contact'); end if;
        update public.profiles set contact_number = private.mobile(p_contact) where id = v_me.id returning * into v_me;
        perform private.log('account_edited', v_me.id, v_me.id, 'Contact number added');
      end if;
      p_contact := v_me.contact_number;
      p_first := v_me.first_name;
      p_surname := v_me.surname;
      -- A request has less room than an account, so the middle name of a very long name is left out.
      p_middle := case when char_length(concat_ws(' ', v_me.first_name, v_me.middle_name, v_me.surname)) <= 120 then v_me.middle_name end;
    end if;
    insert into public.requests (request, requested_by, first_name, middle_name, surname, contact_number, email, item_name, quantity, unit, purpose, return_date)
    values (p_request, case when not v_editor then auth.uid() end, private.name_case(p_first), private.name_case(p_middle), private.name_case(p_surname), private.mobile(p_contact), trim(p_email),
      private.tidy(p_item), p_quantity, private.tidy(p_unit), private.sentence_case(p_purpose), p_return_date)
    returning * into v_new;
    perform private.log_request('request_stored', v_new, v_new.quantity || ' ' || v_new.unit || ' for ' || v_new.requestor);
  end if;
  return jsonb_build_object('status', 'ok') || (to_jsonb(v_new) - array['status', 'request', 'requested_by', 'copied_by']);
end $$;

-- The backup has it too. Only that one part of make_backup() changes, and nothing at all if it is not there exactly once.
do $$
declare
  v_old text := 'p.access, u.email,';
  v_whole text := pg_get_functiondef('public.make_backup()'::regprocedure);
begin
  if (length(v_whole) - length(replace(v_whole, v_old, ''))) / length(v_old) <> 1 then
    raise exception 'make_backup() is not the one this expects.';
  end if;
  execute replace(v_whole, v_old, 'p.access, u.email, p.contact_number,');
end $$;
