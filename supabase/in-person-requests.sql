-- BFP Logistics Database System: what is issued in person is stored in Requested too.
-- Run once, after issue-for-requests.sql, in the Supabase SQL Editor.
-- Issuing in person stores the issued item and an approved request together, or neither. The request
-- holds the email address, contact number, purpose and return date, so both ways work the same from
-- there on. It is never in the list of approved requests to issue, and it sends no copy or approval
-- email. What changes in the issued item changes in its request, also when it is deleted or restored.
-- Items issued without details before this have no request until someone adds the details.

alter table public.requests add column in_person boolean not null default false;
comment on column public.requests.in_person is 'Made by issue_item() for someone at the station. first_name has the whole name, and surname is empty.';

-- In person there is one name. Contact number and purpose can be empty there, because older copies of the website don't ask for them.
drop view private.borrowed;
alter table public.requests drop constraint requests_first_name_check, drop constraint requests_surname_check, drop constraint requests_purpose_check, drop constraint request_contact_number;
alter table public.requests
  add constraint request_first_name check (char_length(first_name) between 1 and case when in_person then 120 else 60 end),
  add constraint request_surname check (case when in_person then surname = '' else char_length(surname) between 1 and 60 end),
  add constraint request_purpose check (char_length(purpose) between case when in_person then 0 else 1 end and 200),
  add constraint request_contact_number check (contact_number ~ '^09[0-9]{2}-[0-9]{3}-[0-9]{4}$' or in_person and contact_number = ''),
  add constraint in_person_is_approved check (not in_person or status = 'approved');
alter table public.requests drop constraint requestor_fits;
alter table public.requests drop column requestor;
alter table public.requests add column requestor text not null
  generated always as (rtrim(first_name || ' ' || coalesce(middle_name || ' ', '') || surname)) stored;
alter table public.requests add constraint requestor_fits check (char_length(first_name || ' ' || coalesce(middle_name || ' ', '') || surname) <= 121);

-- What was issued in person before this gets its request, without a contact number and a purpose.
do $$
declare v_one record; v_id bigint;
begin
  for v_one in select i.*, p.email, p.return_date from public.issues i join public.in_person p on p.id = i.id where i.request_id is null order by i.id loop
    insert into public.requests (request, in_person, first_name, surname, contact_number, email, item_name, quantity, unit, purpose, return_date, requested_at, status, decided_by, decided_at, archived_at, archived_by)
    values (gen_random_uuid(), true, v_one.borrower, '', '', v_one.email, v_one.item_name, v_one.quantity, v_one.unit, '', v_one.return_date, v_one.issued_at, 'approved', v_one.issued_by, v_one.issued_at, v_one.archived_at, v_one.archived_by)
    returning id into v_id;
    update public.issues set request_id = v_id where id = v_one.id;
    update private.emails set request_id = v_id, issue_id = null where issue_id = v_one.id;
  end loop;
end $$;
set constraints all immediate;
drop index private.one_reminder_a_day_in_person;
alter table private.emails drop constraint about_one;
alter table private.emails drop column issue_id;
alter table private.emails alter column request_id set not null;
comment on table private.emails is 'Every email that was started. A reminder is started once a day for each request at most.';

-- Older copies of the website still read the email address and the return date from here.
drop table public.in_person;
create view public.in_person with (security_invoker = true) as
  select i.id, q.email, q.return_date from public.issues i join public.requests q on q.id = i.request_id where q.in_person;
revoke all on public.in_person from public, anon, authenticated;
grant select on public.in_person to authenticated;
drop function public.extend_issue(bigint, date); -- extend_return_date() does both.

create view private.borrowed as
  select i.id, i.request_id, i.quantity, i.returned, i.unit, i.item_name, i.serial_number, q.code, q.first_name, q.requestor, q.email, q.return_date
  from public.issues i join public.requests q on q.id = i.request_id
  where i.archived_at is null and q.status = 'approved' and q.archived_at is null;
revoke all on private.borrowed from public, anon, authenticated;

-- An in-person request belongs to its own issued item, so no other item can be issued for it.
create or replace function private.can_issue_for(p_request_id bigint) returns boolean
language sql stable set search_path = '' as $$
  select exists (select from public.requests where id = p_request_id and status = 'approved' and archived_at is null and not in_person);
$$;

create function private.store_in_person(p_item public.items, p_quantity integer, p_borrower text, p_email text, p_return_date date, p_contact text, p_purpose text, p_personnel text) returns public.requests
language sql set search_path = '' as $$
  insert into public.requests (request, in_person, first_name, surname, contact_number, email, item_name, quantity, unit, purpose, return_date, status, decided_by, decided_at)
  values (gen_random_uuid(), true, private.name_case(p_borrower), '', coalesce(private.mobile(p_contact), ''), trim(p_email), p_item.name, p_quantity, p_item.unit,
    coalesce(private.sentence_case(p_purpose), ''), p_return_date, 'approved', p_personnel, now())
  returning *;
$$;

-- Keeps the in-person request the same as its issued item, whoever changes that: Issuance, or Inventory when an item is corrected.
create function private.same_in_request() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.requests set item_name = new.item_name, quantity = new.quantity, unit = new.unit, first_name = new.borrower, archived_at = new.archived_at, archived_by = new.archived_by
  where id = new.request_id and in_person;
  return null;
end $$;
create trigger same_in_request after update of item_name, unit, quantity, borrower, request_id, archived_at on public.issues
  for each row when (new.request_id is not null) execute function private.same_in_request();
revoke all on function private.store_in_person(public.items, integer, text, text, date, text, text, text), private.same_in_request() from public;

drop function public.issue_item(uuid, bigint, integer, text, bigint, text, date), public.edit_issue(bigint, bigint, integer, text, bigint, text, date);

-- With a request, only the item and the quantity count. Without one it is in person, and the borrower,
-- email address and return date are needed. The website also asks for the contact number and the purpose.
create function public.issue_item(p_request uuid, p_id bigint, p_quantity integer, p_borrower text, p_request_id bigint default null,
  p_email text default null, p_return_date date default null, p_contact text default null, p_purpose text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_personnel text := private.require_editor();
  v_item public.items;
  v_issue public.issues;
  v_request public.requests;
begin
  perform pg_advisory_xact_lock(hashtextextended('items', 0)); -- The request can't be issued, deleted or changed meanwhile.
  select * into v_item from public.items where id = p_id for update;
  -- The same form sent twice counts once.
  select * into v_issue from public.issues where request = p_request;
  if v_issue.id is null then
    if v_item.id is null or v_item.archived_at is not null then
      raise exception 'not_found' using errcode = 'PT404';
    end if;
    if p_quantity > v_item.stock then
      return jsonb_build_object('status', 'not_enough', 'stock', v_item.stock);
    end if;
    -- Only an approved request can be chosen. Someone may have deleted it meanwhile.
    if p_request_id is not null and not private.can_issue_for(p_request_id) then return jsonb_build_object('status', 'request_gone'); end if;
    if private.issue_for(p_request_id) is not null then return jsonb_build_object('status', 'request_used'); end if;
    if p_request_id is null then
      if p_email is null or p_return_date is null then raise exception 'details_needed'; end if;
      if not private.good_date(p_return_date) then return jsonb_build_object('status', 'bad_date'); end if;
    end if;
    if p_request_id is null then
      v_request := private.store_in_person(v_item, p_quantity, p_borrower, p_email, p_return_date, p_contact, p_purpose, v_personnel);
    else
      select * into v_request from public.requests where id = p_request_id;
    end if;
    insert into public.issues (request, request_id, item_id, serial_number, item_name, unit, quantity, borrower, issued_by)
    values (p_request, v_request.id, v_item.id, v_item.serial_number, v_item.name, v_item.unit, p_quantity, v_request.requestor, v_personnel)
    returning * into v_issue;
    update public.items set stock = stock - p_quantity where id = p_id returning * into v_item;
    perform private.log_item('item_issued', v_item, v_issue.code || ': ' || v_issue.quantity || ' ' || v_item.unit || ' to ' || v_issue.borrower || ' for ' || v_request.code || '. Current stock: ' || v_item.stock);
  end if;
  return jsonb_build_object('status', 'ok', 'stock', v_item.stock, 'id', v_issue.id, 'code', v_issue.code,
    'serial_number', v_issue.serial_number, 'item_name', v_issue.item_name, 'quantity', v_issue.quantity, 'unit', v_issue.unit,
    'borrower', v_issue.borrower, 'request_id', v_issue.request_id, 'request_code', (select code from public.requests where id = v_issue.request_id), 'borrowed_at', v_issue.borrowed_at, 'issued_by', v_issue.issued_by, 'issued_at', v_issue.issued_at);
end $$;

-- p_request_id: 0 keeps the request it has, null makes it in person. What is null in person stays as it was.
create function public.edit_issue(p_id bigint, p_item_id bigint, p_quantity integer, p_borrower text, p_request_id bigint default 0,
  p_email text default null, p_return_date date default null, p_contact text default null, p_purpose text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_personnel text;
  v_old public.issues;
  v_new public.issues;
  v_item public.items;
  v_changes text;
  v_request_id bigint;
  v_had public.requests; -- The in-person request it had, and has.
  v_has public.requests;
begin
  v_personnel := private.require_editor();
  v_old := private.hold_issue(p_id, false, p_item_id);
  select * into v_had from public.requests where id = v_old.request_id and in_person;
  v_request_id := case when p_request_id = 0 then v_old.request_id else coalesce(p_request_id, v_had.id) end;
  -- The request it already has may be deleted meanwhile. Another one must be approved.
  if v_request_id is not null and v_request_id is distinct from v_old.request_id then
    if not private.can_issue_for(v_request_id) then return jsonb_build_object('status', 'request_gone'); end if;
    if private.issue_for(v_request_id) is not null then return jsonb_build_object('status', 'request_used'); end if;
  end if;
  -- In person. An early item without details can stay without them.
  if v_request_id is null and (p_email is null) <> (p_return_date is null) or v_request_id is null and p_email is null and v_old.request_id is not null then
    raise exception 'details_needed';
  end if;
  if (v_request_id is null or v_request_id = v_had.id) and p_return_date is not null and not private.good_date(p_return_date, v_had.return_date) then
    return jsonb_build_object('status', 'bad_date');
  end if;
  -- The item it already has may be archived meanwhile. Another one must be in the inventory.
  select * into v_item from public.items where id = p_item_id and (archived_at is null or id = v_old.item_id);
  if v_item.id is null then raise exception 'not_found' using errcode = 'PT404'; end if;
  if v_old.returned > 0 and v_item.id <> v_old.item_id then
    return jsonb_build_object('status', 'has_returns');
  end if;
  if v_old.returned > 0 and p_quantity < v_old.returned then
    return jsonb_build_object('status', 'below_returned', 'returned', v_old.returned);
  end if;
  -- What came back is in the stock already, so together they can be more than the station has.
  if v_item.id = v_old.item_id then v_item.stock := least(v_item.stock + v_old.quantity, v_item.quantity); end if;
  if p_quantity > v_item.stock then
    return jsonb_build_object('status', 'not_enough', 'stock', v_item.stock);
  end if;
  if v_request_id is null and p_email is not null then
    v_has := private.store_in_person(v_item, p_quantity, p_borrower, p_email, p_return_date, p_contact, p_purpose, v_personnel);
    v_request_id := v_has.id;
  elsif v_request_id = v_had.id then
    update public.requests set first_name = private.name_case(p_borrower), email = coalesce(trim(p_email), email), return_date = coalesce(p_return_date, return_date),
      contact_number = coalesce(private.mobile(p_contact), contact_number), purpose = coalesce(private.sentence_case(p_purpose), purpose)
    where id = v_had.id returning * into v_has;
  end if;
  update public.issues set item_id = v_item.id, serial_number = v_item.serial_number, item_name = v_item.name, unit = v_item.unit,
    quantity = p_quantity, borrower = coalesce((select requestor from public.requests where id = v_request_id), private.tidy(p_borrower)), request_id = v_request_id
  where id = p_id returning * into v_new;
  -- It is for an online request now, so the in-person one is not about anything anymore.
  if v_had.id <> v_new.request_id then update public.requests set archived_at = now(), archived_by = v_personnel where id = v_had.id and archived_at is null; end if;
  if v_old.item_id = v_new.item_id then
    update public.items set stock = stock + v_old.quantity - v_new.quantity where id = v_new.item_id returning * into v_item;
  else
    update public.items set stock = stock + v_old.quantity where id = v_old.item_id;
    update public.items set stock = stock - v_new.quantity where id = v_new.item_id returning * into v_item;
  end if;
  v_changes := concat_ws('. ',
    case when v_old.item_id <> v_new.item_id then 'Item: ' || v_old.item_name || ', ' || v_old.serial_number || ' to ' || v_new.item_name || ', ' || v_new.serial_number end,
    case when v_old.quantity <> v_new.quantity then 'Quantity: ' || v_old.quantity || ' to ' || v_new.quantity end,
    case when v_old.borrower <> v_new.borrower then 'Borrower: ' || v_old.borrower || ' to ' || v_new.borrower end,
    case when v_old.request_id is distinct from v_new.request_id then 'Request: ' || coalesce((select code from public.requests where id = v_old.request_id), 'none')
      || ' to ' || coalesce((select code from public.requests where id = v_new.request_id), 'none') end,
    case when v_had.id = v_has.id and v_had.return_date <> v_has.return_date then 'Return date: ' || to_char(v_had.return_date, 'FMDD Mon YYYY') || ' to ' || to_char(v_has.return_date, 'FMDD Mon YYYY') end,
    case when v_had.id = v_has.id and v_had.purpose <> v_has.purpose then 'Purpose changed' end,
    case when v_had.id = v_has.id and v_had.contact_number <> v_has.contact_number then 'Contact number changed' end,
    case when v_had.id = v_has.id and v_had.email <> v_has.email then 'Email address changed' end);
  if v_changes <> '' then perform private.log_issue('issue_edited', v_new, v_changes || '. Current stock: ' || v_item.stock); end if;
  return jsonb_build_object('status', 'ok', 'id', v_new.id, 'code', v_new.code, 'stock', v_item.stock);
end $$;

revoke all on function public.issue_item(uuid, bigint, integer, text, bigint, text, date, text, text), public.edit_issue(bigint, bigint, integer, text, bigint, text, date, text, text) from public, anon;
grant execute on function public.issue_item(uuid, bigint, integer, text, bigint, text, date, text, text), public.edit_issue(bigint, bigint, integer, text, bigint, text, date, text, text) to authenticated;

/* Requested: deleting or restoring an in-person request does the same to its issued item. */

create or replace function public.archive_request(p_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_personnel text := private.require_editor();
  v_request public.requests := private.hold_request(p_id, false);
begin
  if v_request.in_person then return public.archive_issue((select id from public.issues where request_id = p_id and archived_at is null)); end if;
  update public.requests set archived_at = now(), archived_by = v_personnel where id = p_id;
  perform private.log_request('request_archived', v_request, 'It was ' || v_request.status || '. Requestor: ' || v_request.requestor);
  return jsonb_build_object('status', 'ok');
end $$;

create or replace function public.restore_request(p_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := private.require_superadmin(); -- Admins can delete, but not restore.
  v_request public.requests := private.hold_request(p_id, true);
  v_issue_id bigint;
begin
  if v_request.in_person then
    select id into v_issue_id from public.issues where request_id = p_id and archived_at is not null;
    if v_issue_id is null then return jsonb_build_object('status', 'no_issue'); end if; -- Its item was changed to an online request.
    return public.restore_issue(v_issue_id);
  end if;
  update public.requests set archived_at = null, archived_by = null where id = p_id;
  perform private.log_request('request_restored', v_request, 'It is ' || v_request.status || '. Requestor: ' || v_request.requestor);
  return jsonb_build_object('status', 'ok');
end $$;

/* Emails: the same as in issue-for-requests.sql. Now every one of them is about a request. */

create or replace function public.claim_email(p_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_run private.email_runs := private.run_of(p_key);
  v_one private.borrowed;
  v_kind text := 'thanks';
  v_email private.emails;
begin
  perform pg_advisory_xact_lock(hashtextextended('items', 0)); -- What is borrowed can't change meanwhile.
  select b.* into v_one from private.borrowed b
  where b.id in (select r.issue_id from public.returns r where r.returned_at > now() - interval '3 days') and private.thanks_due(b.id)
  order by b.id limit 1;
  if v_one.id is null and v_run.reminders then
    v_kind := 'reminder';
    select b.* into v_one from private.borrowed b
    where b.return_date <= private.today() and b.returned < b.quantity
      and not exists (select from private.emails e where e.kind = 'reminder' and e.day = private.today() and (e.request_id = b.request_id or b.id = any (e.issue_ids))
        and (e.state <> 'failed' or e.tried_at > now() - interval '5 minutes'))
    order by b.id limit 1;
  end if;
  if v_one.id is null then return jsonb_build_object('status', 'none'); end if;
  -- One that failed is tried again. A new one is noted before it is sent.
  update private.emails set state = 'sending', attempts = attempts + 1, run_id = v_run.id, tried_at = now(), issue_ids = array[v_one.id],
      request_id = v_one.request_id
    where id = (select max(id) from private.emails e where e.kind = v_kind and e.state = 'failed' and (v_kind = 'thanks' or e.day = private.today())
      and (e.request_id = v_one.request_id or v_one.id = any (e.issue_ids))) returning * into v_email;
  if v_email.id is null then
    insert into private.emails (kind, request_id, issue_ids, run_id)
    values (v_kind, v_one.request_id, array[v_one.id], v_run.id) returning * into v_email;
  end if;
  return jsonb_build_object('status', 'ok', 'id', v_email.id, 'kind', v_kind, 'code', v_one.code, 'first_name', v_one.first_name,
    'requestor', v_one.requestor, 'email', v_one.email, 'return_date', v_one.return_date, 'days_late', private.today() - v_one.return_date,
    'items', jsonb_build_array(jsonb_build_object('item_name', v_one.item_name, 'serial_number', v_one.serial_number, 'unit', v_one.unit,
      'quantity', case when v_kind = 'thanks' then v_one.quantity else v_one.quantity - v_one.returned end)));
end $$;

create or replace function public.finish_email(p_key text, p_id bigint, p_state text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_run private.email_runs := private.run_of(p_key);
  v_email private.emails;
begin
  if p_state is null or p_state not in ('sent', 'failed', 'unsure') then raise exception 'bad_state'; end if;
  update private.emails set state = p_state where id = p_id and run_id = v_run.id and state = 'sending' returning * into v_email;
  if v_email.id is not null and (p_state = 'sent' or v_email.attempts = 1) then
    insert into private.activity (kind, actor, about, details)
    select case when p_state <> 'sent' then 'email_failed' when v_email.kind = 'thanks' then 'thanks_sent' else 'reminder_sent' end, 'The system', q.requestor || ' (' || q.code || ')',
      case when p_state = 'sent' then '' when v_email.kind = 'thanks' then 'Thank-you email. ' else 'Reminder email. ' end
        || case when v_email.kind = 'thanks' then 'Everything was returned: ' else 'Still borrowed: ' end
        || (select string_agg((case when v_email.kind = 'thanks' then quantity else quantity - returned end) || ' ' || unit || ' of ' || item_name, ', ' order by id) from public.issues where id = any (v_email.issue_ids))
        || case when v_email.kind = 'reminder' then '. Return date: ' || to_char(q.return_date, 'FMDD Mon YYYY') else '' end
    from public.requests q where q.id = v_email.request_id;
  end if;
  return jsonb_build_object('status', 'ok');
end $$;

/* Backup: the same as in issue-for-requests.sql. Requested says which ones were in person. */

create or replace function public.make_backup() returns json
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
    select code as id, serial_number, name as item_name, quantity, unit, category, personnel as inventory_personnel,
      to_char(stored_at at time zone 'Asia/Manila', 'YYYY-MM-DD HH24:MI:SS') as inventory_date, stock as current_stock,
      case when archived_at is null then 'In the inventory' else 'Archived' end as status, archived_by as deleted_by,
      to_char(archived_at at time zone 'Asia/Manila', 'YYYY-MM-DD HH24:MI:SS') as date_deleted
    from public.items i order by i.id) t;
  v_sheets := v_sheets || json_build_object('name', 'Inventory', 'rows', coalesce(v_rows, '[]'::json));
  select json_agg(t) into v_rows from (
    select code as id, serial_number, item_name, quantity, unit, returned as already_returned, borrower as name_of_borrower,
      case when exists (select from public.requests q where q.id = s.request_id and not q.in_person) then 'Online' else 'In person' end as asked,
      (select q.code from public.requests q where q.id = s.request_id) as request_id,
      to_char(borrowed_at at time zone 'Asia/Manila', 'YYYY-MM-DD HH24:MI:SS') as borrowed_date, issued_by as issuance_personnel,
      to_char(issued_at at time zone 'Asia/Manila', 'YYYY-MM-DD HH24:MI:SS') as issued_date,
      case when archived_at is null then 'Issued' else 'Archived' end as status, archived_by as deleted_by,
      to_char(archived_at at time zone 'Asia/Manila', 'YYYY-MM-DD HH24:MI:SS') as date_deleted
    from public.issues s order by s.id) t;
  v_sheets := v_sheets || json_build_object('name', 'Issued items', 'rows', coalesce(v_rows, '[]'::json));
  select json_agg(t) into v_rows from (
    select code as id, serial_number, item_name, quantity, unit, category, remarks, checked_by,
      to_char(checked_at at time zone 'Asia/Manila', 'YYYY-MM-DD HH24:MI:SS') as checked_date,
      case when archived_at is null then 'Damaged' else 'Archived' end as status, archived_by as deleted_by,
      to_char(archived_at at time zone 'Asia/Manila', 'YYYY-MM-DD HH24:MI:SS') as date_deleted
    from public.damages d order by d.id) t;
  v_sheets := v_sheets || json_build_object('name', 'Damaged', 'rows', coalesce(v_rows, '[]'::json));
  select json_agg(t) into v_rows from (
    select r.code as id, s.code as issuance_id, r.serial_number, r.item_name, r.quantity, r.unit, r.borrower as name_of_borrower,
      r.received_by as name_of_receiver, r.returned_by as name_of_returner,
      to_char(r.returned_at at time zone 'Asia/Manila', 'YYYY-MM-DD HH24:MI:SS') as returned_date,
      case when r.archived_at is null then 'Returned' else 'Archived' end as status, r.archived_by as deleted_by,
      to_char(r.archived_at at time zone 'Asia/Manila', 'YYYY-MM-DD HH24:MI:SS') as date_deleted
    from public.returns r join public.issues s on s.id = r.issue_id order by r.id) t;
  v_sheets := v_sheets || json_build_object('name', 'Returned', 'rows', coalesce(v_rows, '[]'::json));
  select json_agg(t) into v_rows from (
    select q.code as id, case when q.in_person then 'In person' else 'Online' end as asked, q.item_name, q.quantity, q.unit, q.requestor, q.purpose, to_char(q.return_date, 'YYYY-MM-DD') as return_date,
      q.contact_number, q.email as email_address, to_char(q.requested_at at time zone 'Asia/Manila', 'YYYY-MM-DD HH24:MI:SS') as requested_date,
      initcap(q.status) as decision, q.decided_by, to_char(q.decided_at at time zone 'Asia/Manila', 'YYYY-MM-DD HH24:MI:SS') as decided_date,
      case when q.archived_at is null then 'Requested' else 'Archived' end as status, q.archived_by as deleted_by,
      to_char(q.archived_at at time zone 'Asia/Manila', 'YYYY-MM-DD HH24:MI:SS') as date_deleted
    from public.requests q order by q.id) t;
  v_sheets := v_sheets || json_build_object('name', 'Requested', 'rows', coalesce(v_rows, '[]'::json));
  select json_agg(t) into v_rows from (
    select to_char(at at time zone 'Asia/Manila', 'YYYY-MM-DD HH24:MI:SS') as time, kind as activity, actor as done_by, about, details
    from private.activity order by id desc) t;
  v_sheets := v_sheets || json_build_object('name', 'Activity log', 'rows', v_rows);
  for v_table in select tablename from pg_catalog.pg_tables where schemaname = 'public' and tablename not in ('profiles', 'categories', 'items', 'issues', 'damages', 'returns', 'requests') order by tablename loop
    execute format('select json_agg(t) from public.%I t', v_table) into v_rows;
    v_sheets := v_sheets || json_build_object('name', v_table, 'rows', coalesce(v_rows, '[]'::json));
  end loop;
  return array_to_json(v_sheets);
end $$;
