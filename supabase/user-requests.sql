-- BFP Logistics Database System: Users can send a request, and see only their own.
-- Run once, after in-person-requests.sql, in the Supabase SQL Editor.
-- Nothing changes for the Super admin and the Admins. A User reads only the requests they sent with their
-- own account, never anyone else's. The two functions let them store a request, always with the email
-- address of their own account, and get one copy of it by email.

alter table public.requests add column requested_by uuid;
create index requests_requested_by on public.requests (requested_by);
comment on column public.requests.requested_by is 'The User account that sent it. Empty when an Admin stored it for someone, so an Admin who becomes a User sees none of those.';

-- Next to "Admins read requests". Deleted requests are left out, the same as in Inventory.
create policy "Users read their own requests" on public.requests for select to authenticated
  using (requested_by = (select auth.uid()) and archived_at is null
    and (select access from public.profiles where id = (select auth.uid())) = 'user');

-- True for an Admin or Super admin, false for a User. Stops everyone else.
create function private.is_editor() returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare v_id uuid := private.require_approved();
begin
  return (select access in ('admin', 'superadmin') from public.profiles where id = v_id);
end $$;
revoke all on function private.is_editor() from public;

create or replace function public.store_request(p_request uuid, p_first text, p_middle text, p_surname text, p_contact text, p_email text,
  p_item text, p_quantity integer, p_unit text, p_purpose text, p_return_date date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_editor boolean := private.is_editor();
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
      -- Whatever was sent, so a User can't have the station email someone else.
      select email into p_email from auth.users where id = auth.uid();
    end if;
    insert into public.requests (request, requested_by, first_name, middle_name, surname, contact_number, email, item_name, quantity, unit, purpose, return_date)
    values (p_request, case when not v_editor then auth.uid() end, private.name_case(p_first), private.name_case(p_middle), private.name_case(p_surname), private.mobile(p_contact), trim(p_email),
      private.tidy(p_item), p_quantity, private.tidy(p_unit), private.sentence_case(p_purpose), p_return_date)
    returning * into v_new;
    perform private.log_request('request_stored', v_new, v_new.quantity || ' ' || v_new.unit || ' for ' || v_new.requestor);
  end if;
  return jsonb_build_object('status', 'ok') || (to_jsonb(v_new) - array['status', 'request', 'requested_by', 'copied_by']);
end $$;

-- The same as in names-and-copies.sql. A User gets it only for a request they stored themselves, and
-- anyone else's is "not found", the same as one that does not exist.
create or replace function public.claim_copy(p_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_editor boolean := private.is_editor();
  v_request public.requests := private.hold_request(p_id, false);
begin
  if not v_editor and v_request.requested_by is distinct from auth.uid() then
    raise exception 'not_found' using errcode = 'PT404';
  end if;
  if v_request.copied_at is not null or v_request.status <> 'waiting' or v_request.requested_at < now() - interval '10 minutes' then
    return jsonb_build_object('status', 'no_copy');
  end if;
  if (select count(*) from public.requests where copied_by = auth.uid() and copied_at > now() - interval '1 hour') >= 60
    or (select count(*) from public.requests where lower(email) = lower(v_request.email) and copied_at > now() - interval '1 day') >= 20 then
    return jsonb_build_object('status', 'too_many');
  end if;
  update public.requests set copied_at = now(), copied_by = auth.uid() where id = p_id;
  return jsonb_build_object('status', 'ok', 'code', v_request.code, 'first_name', v_request.first_name, 'requestor', v_request.requestor,
    'email', v_request.email, 'contact_number', v_request.contact_number, 'item_name', v_request.item_name, 'quantity', v_request.quantity,
    'unit', v_request.unit, 'purpose', v_request.purpose, 'return_date', v_request.return_date);
end $$;
