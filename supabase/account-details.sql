-- BFP Logistics Database System: a User's request takes the name and email address from their account.
-- Run once, after no-account-requests.sql, in the Supabase SQL Editor.
-- The form of the Users doesn't ask for them anymore. This is the function from user-requests.sql, and
-- only what it does for a User is different. The Super admin and the Admins still type who is asking.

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
      select * into v_me from public.profiles where id = auth.uid();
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
