-- BFP Logistics Database System: a request is only a request.
-- Run once, after requests.sql, in the Supabase SQL Editor.
-- Requests no longer touch the inventory. The item is whatever the requestor typed, also when it is
-- not in Inventory. Approving marks the request and emails the requestor. The Super admin or an Admin
-- then issues the item in Issuance, and that takes it off the stock. So only issued items are returned.

-- Names, the purpose and the contact number are written the same way every time, whatever was typed.

-- Under the old rule an approved request took its quantity off the stock. Put it back, because now
-- only issuing takes anything off. If something was returned for a request already, stop and change nothing.
do $$ begin
  if exists (select from public.returns where request_id is not null) then
    raise exception 'Something was returned for a request. Sort that out first.';
  end if;
  update public.items i set stock = stock + q.quantity
  from (select item_id, sum(quantity)::integer as quantity from public.requests where status = 'approved' and archived_at is null group by item_id) q
  where i.id = q.item_id;
end $$;

/* Returned: the functions are the same as in returns.sql again. */

drop function public.store_return(uuid, bigint, integer, text, bigint), public.edit_return(bigint, bigint, integer, text, bigint),
  public.archive_return(bigint), public.restore_return(bigint), private.hold_return(bigint, boolean, bigint),
  private.find_given(bigint, bigint), private.count_returned(public.returns, integer);
drop view private.given;
alter table public.returns drop constraint return_of_one_record, drop constraint returns_request, drop column request_id;
alter table public.returns alter column issue_id set not null;
comment on column public.items.stock is 'How many are left: the quantity minus everything damaged or still borrowed. Only the functions change it.';

create function public.store_return(p_request uuid, p_issue_id bigint, p_quantity integer, p_returner text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_personnel text := private.require_editor();
  v_issue public.issues;
  v_return public.returns;
  v_stock integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('items', 0));
  -- The same form sent twice counts once.
  select * into v_return from public.returns where request = p_request;
  if v_return.id is null then
    select * into v_issue from public.issues where id = p_issue_id and archived_at is null for update;
    if v_issue.id is null then raise exception 'not_found' using errcode = 'PT404'; end if;
    if p_quantity > v_issue.quantity - v_issue.returned then
      return jsonb_build_object('status', 'too_many', 'borrowed', v_issue.quantity - v_issue.returned);
    end if;
    insert into public.returns (request, issue_id, item_id, serial_number, item_name, unit, borrower, quantity, received_by, returned_by)
    values (p_request, v_issue.id, v_issue.item_id, v_issue.serial_number, v_issue.item_name, v_issue.unit, v_issue.borrower, p_quantity, v_personnel, private.tidy(p_returner))
    returning * into v_return;
    update public.issues set returned = returned + p_quantity where id = v_issue.id;
    update public.items set stock = stock + p_quantity where id = v_issue.item_id returning stock into v_stock;
    perform private.log_return('return_stored', v_return, v_return.quantity || ' ' || v_return.unit || ' of ' || v_issue.code || ', borrowed by ' || v_return.borrower || ', brought back by ' || v_return.returned_by || '. Current stock: ' || v_stock);
  else
    select stock into v_stock from public.items where id = v_return.item_id;
  end if;
  return jsonb_build_object('status', 'ok', 'stock', v_stock, 'id', v_return.id, 'code', v_return.code,
    'serial_number', v_return.serial_number, 'item_name', v_return.item_name, 'quantity', v_return.quantity, 'unit', v_return.unit,
    'borrower', v_return.borrower, 'received_by', v_return.received_by, 'returned_by', v_return.returned_by, 'returned_at', v_return.returned_at);
end $$;

create function private.hold_return(p_id bigint, p_archived boolean, p_other_issue bigint default null) returns public.returns
language plpgsql security definer set search_path = '' as $$
declare v_return public.returns;
begin
  perform pg_advisory_xact_lock(hashtextextended('items', 0));
  select * into v_return from public.returns where id = p_id and (archived_at is not null) = p_archived for update;
  if v_return.id is null then raise exception 'not_found' using errcode = 'PT404'; end if;
  perform 1 from public.issues where id in (v_return.issue_id, p_other_issue) order by id for update;
  perform 1 from public.items where id in (select item_id from public.issues where id in (v_return.issue_id, p_other_issue)) order by id for update;
  return v_return;
end $$;

create function public.edit_return(p_id bigint, p_issue_id bigint, p_quantity integer, p_returner text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_old public.returns;
  v_new public.returns;
  v_issue public.issues;
  v_borrowed integer;
  v_stock integer;
  v_changes text;
begin
  perform private.require_editor();
  v_old := private.hold_return(p_id, false, p_issue_id);
  select * into v_issue from public.issues where id = p_issue_id and archived_at is null;
  if v_issue.id is null then raise exception 'not_found' using errcode = 'PT404'; end if;
  v_borrowed := v_issue.quantity - v_issue.returned + case when v_issue.id = v_old.issue_id then v_old.quantity else 0 end;
  if p_quantity > v_borrowed then
    return jsonb_build_object('status', 'too_many', 'borrowed', v_borrowed);
  end if;
  -- What came back may be issued to someone else, or damaged, by now. Then it can't be taken off the stock.
  select stock into v_stock from public.items where id = v_old.item_id;
  if v_old.quantity - v_stock > (case when v_issue.item_id = v_old.item_id then p_quantity else 0 end) then
    return jsonb_build_object('status', 'used_again', 'same_item', v_issue.item_id = v_old.item_id, 'least', v_old.quantity - v_stock);
  end if;
  update public.returns set issue_id = v_issue.id, item_id = v_issue.item_id, serial_number = v_issue.serial_number, item_name = v_issue.item_name,
    unit = v_issue.unit, borrower = v_issue.borrower, quantity = p_quantity, returned_by = private.tidy(p_returner)
  where id = p_id returning * into v_new;
  update public.issues set returned = returned - v_old.quantity where id = v_old.issue_id;
  update public.issues set returned = returned + v_new.quantity where id = v_new.issue_id;
  if v_old.item_id = v_new.item_id then
    update public.items set stock = stock - v_old.quantity + v_new.quantity where id = v_new.item_id returning stock into v_stock;
  else
    update public.items set stock = stock - v_old.quantity where id = v_old.item_id;
    update public.items set stock = stock + v_new.quantity where id = v_new.item_id returning stock into v_stock;
  end if;
  v_changes := concat_ws('. ',
    case when v_old.item_id <> v_new.item_id then 'Item: ' || v_old.item_name || ', ' || v_old.serial_number || ' to ' || v_new.item_name || ', ' || v_new.serial_number end,
    case when v_old.quantity <> v_new.quantity then 'Quantity: ' || v_old.quantity || ' to ' || v_new.quantity end,
    case when v_old.borrower <> v_new.borrower then 'Borrower: ' || v_old.borrower || ' to ' || v_new.borrower end,
    case when v_old.issue_id <> v_new.issue_id then 'Now for ' || v_issue.code end,
    case when v_old.returned_by <> v_new.returned_by then 'Returner: ' || v_old.returned_by || ' to ' || v_new.returned_by end);
  if v_changes <> '' then perform private.log_return('return_edited', v_new, v_changes || '. Current stock: ' || v_stock); end if;
  return jsonb_build_object('status', 'ok', 'id', v_new.id, 'code', v_new.code, 'stock', v_stock);
end $$;

create function public.archive_return(p_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_personnel text := private.require_editor();
  v_return public.returns := private.hold_return(p_id, false);
  v_stock integer;
begin
  select stock into v_stock from public.items where id = v_return.item_id;
  if v_return.quantity > v_stock then -- It was issued again, or damaged, meanwhile.
    return jsonb_build_object('status', 'not_enough', 'stock', v_stock);
  end if;
  update public.returns set archived_at = now(), archived_by = v_personnel where id = p_id;
  update public.issues set returned = returned - v_return.quantity where id = v_return.issue_id;
  update public.items set stock = stock - v_return.quantity where id = v_return.item_id returning stock into v_stock;
  perform private.log_return('return_archived', v_return, v_return.quantity || ' ' || v_return.unit || ' borrowed again by ' || v_return.borrower || '. Current stock: ' || v_stock);
  return jsonb_build_object('status', 'ok', 'stock', v_stock);
end $$;

create function public.restore_return(p_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := private.require_superadmin(); -- Admins can delete, but not restore.
  v_return public.returns := private.hold_return(p_id, true);
  v_issue public.issues;
  v_stock integer;
begin
  select * into v_issue from public.issues where id = v_return.issue_id;
  if v_issue.archived_at is not null then
    return jsonb_build_object('status', 'issue_archived', 'code', v_issue.code);
  end if;
  if v_return.quantity > v_issue.quantity - v_issue.returned then -- It was stored again meanwhile.
    return jsonb_build_object('status', 'too_many', 'borrowed', v_issue.quantity - v_issue.returned);
  end if;
  update public.returns set archived_at = null, archived_by = null where id = p_id;
  update public.issues set returned = returned + v_return.quantity where id = v_return.issue_id;
  update public.items set stock = stock + v_return.quantity where id = v_return.item_id returning stock into v_stock;
  perform private.log_return('return_restored', v_return, v_return.quantity || ' ' || v_return.unit || ' back in the stock. Current stock: ' || v_stock);
  return jsonb_build_object('status', 'ok', 'stock', v_stock);
end $$;

revoke all on function private.hold_return(bigint, boolean, bigint) from public;
revoke all on function public.store_return(uuid, bigint, integer, text), public.edit_return(bigint, bigint, integer, text), public.archive_return(bigint), public.restore_return(bigint) from public, anon;
grant execute on function public.store_return(uuid, bigint, integer, text), public.edit_return(bigint, bigint, integer, text), public.archive_return(bigint), public.restore_return(bigint) to authenticated;

/* Requested */

drop function public.store_request(uuid, text, text, text, text, text, bigint, integer, text, date), public.edit_request(bigint, text, text, text, text, text, bigint, integer, text, date),
  private.request_problem(public.items, integer, date, date);
alter table public.requests drop constraint requests_for_returns, drop constraint requests_item, drop constraint only_approved_returned,
  drop column item_id, drop column serial_number, drop column returned;
alter table public.requests add constraint request_item_name check (char_length(item_name) between 1 and 120),
  add constraint request_unit check (char_length(unit) between 1 and 30),
  add constraint request_quantity check (quantity <= 1000000);
comment on column public.requests.item_name is 'What the requestor typed. It does not have to be in Inventory.';
comment on column public.requests.status is 'approved: the requestor may pick it up. The stock changes only when it is issued in Issuance.';

-- juan santos and JUAN SANTOS become Juan Santos. McArthur, JP and III stay.
create function private.name_case(p_text text) returns text
language sql stable set search_path = '' as $$
  select string_agg(case
    when t ~* '^(ii|iii|iv)$' then upper(t)
    when t = lower(t) or (t = upper(t) and char_length(t) > 2 and t !~ '^[IVX]+$') then upper(left(t, 1)) || lower(substr(t, 2))
    else t end, '' order by n)
  from regexp_matches(private.tidy(p_text), '[^ ''’.-]+|[ ''’.-]+', 'g') with ordinality as x(m, n), lateral (select m[1] as t) y;
$$;

-- A capital at the start of each sentence. Words with their own capitals stay, such as BFP or Tanay.
-- When everything was typed in capitals, only the short names in this list stay. js/requests.js has the same one.
create function private.sentence_case(p_text text) returns text
language sql stable set search_path = '' as $$
  with whole as (select private.tidy(p_text) as v),
  words as (
    select n, case when v = upper(v) and (v like '% %' or char_length(v) > 4)
      and regexp_replace(t, '[^A-Z]', '', 'g') <> all (array['BFP', 'SCBA', 'PPE', 'PNP', 'LGU', 'DRRM', 'MDRRMO', 'EMS']) then lower(t) else t end as t
    from whole, regexp_split_to_table(v, ' ') with ordinality as x(t, n)),
  after as (select n, t, n = 1 or lag(t) over (order by n) ~ '[[:alpha:]]{3,}[.!?]$' as starts from words)
  select string_agg(case when starts then substring(t from '^["''(]*') || upper(substr(t, length(substring(t from '^["''(]*')) + 1, 1)) || substr(t, length(substring(t from '^["''(]*')) + 2)
    else t end, ' ' order by n) from after;
$$;

-- 09171234567 becomes 0917-123-4567. Anything else stays as it is, and the table refuses it.
create function private.mobile(p_text text) returns text
language sql stable set search_path = '' as $$
  select case when p_text ~ '^[0-9 -]+$' and regexp_replace(p_text, '[ -]', '', 'g') ~ '^09[0-9]{9}$'
    then regexp_replace(regexp_replace(p_text, '[ -]', '', 'g'), '^(.{4})(.{3})(.{4})$', '\1-\2-\3') else p_text end;
$$;

update public.requests set first_name = private.name_case(first_name), middle_name = private.name_case(middle_name), surname = private.name_case(surname),
  purpose = private.sentence_case(purpose), contact_number = private.mobile(contact_number);
alter table public.requests drop constraint requests_contact_number_check;
alter table public.requests add constraint request_contact_number check (contact_number ~ '^09[0-9]{2}-[0-9]{3}-[0-9]{4}$');

-- A return date is today or later, and at most five years ahead. One that was stored before may stay.
create function private.good_date(p_new date, p_old date default null) returns boolean
language sql stable set search_path = '' as $$
  select p_new is not distinct from p_old or coalesce(p_new between private.today() and private.today() + 1827, false);
$$;

create function public.store_request(p_request uuid, p_first text, p_middle text, p_surname text, p_contact text, p_email text,
  p_item text, p_quantity integer, p_unit text, p_purpose text, p_return_date date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_personnel text := private.require_editor();
  v_new public.requests;
begin
  perform pg_advisory_xact_lock(hashtextextended('items', 0));
  -- The same form sent twice counts once.
  select * into v_new from public.requests where request = p_request;
  if v_new.id is null then
    if p_return_date is null or not private.good_date(p_return_date) then return jsonb_build_object('status', 'bad_date'); end if;
    insert into public.requests (request, first_name, middle_name, surname, contact_number, email, item_name, quantity, unit, purpose, return_date)
    values (p_request, private.name_case(p_first), private.name_case(p_middle), private.name_case(p_surname), private.mobile(p_contact), trim(p_email),
      private.tidy(p_item), p_quantity, private.tidy(p_unit), private.sentence_case(p_purpose), p_return_date)
    returning * into v_new;
    perform private.log_request('request_stored', v_new, v_new.quantity || ' ' || v_new.unit || ' for ' || v_new.requestor);
  end if;
  return jsonb_build_object('status', 'ok') || (to_jsonb(v_new) - array['status', 'request']);
end $$;

-- Only a request that still waits can be corrected.
create function public.edit_request(p_id bigint, p_first text, p_middle text, p_surname text, p_contact text, p_email text,
  p_item text, p_quantity integer, p_unit text, p_purpose text, p_return_date date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_personnel text := private.require_editor();
  v_old public.requests := private.hold_request(p_id, false);
  v_new public.requests;
  v_changes text;
begin
  if v_old.status <> 'waiting' then return jsonb_build_object('status', 'decided', 'decision', v_old.status); end if;
  if not private.good_date(p_return_date, v_old.return_date) then return jsonb_build_object('status', 'bad_date'); end if;
  update public.requests set first_name = private.name_case(p_first), middle_name = private.name_case(p_middle), surname = private.name_case(p_surname),
    contact_number = private.mobile(p_contact), email = trim(p_email), item_name = private.tidy(p_item), quantity = p_quantity, unit = private.tidy(p_unit),
    purpose = private.sentence_case(p_purpose), return_date = p_return_date
  where id = p_id returning * into v_new;
  v_changes := concat_ws('. ',
    case when v_old.item_name <> v_new.item_name then 'Item: ' || v_old.item_name || ' to ' || v_new.item_name end,
    case when v_old.quantity <> v_new.quantity then 'Quantity: ' || v_old.quantity || ' to ' || v_new.quantity end,
    case when v_old.unit <> v_new.unit then 'Unit: ' || v_old.unit || ' to ' || v_new.unit end,
    case when v_old.requestor <> v_new.requestor then 'Requestor: ' || v_old.requestor || ' to ' || v_new.requestor end,
    case when v_old.purpose <> v_new.purpose then 'Purpose: ' || v_old.purpose || ' to ' || v_new.purpose end,
    case when v_old.return_date <> v_new.return_date then 'Return date: ' || v_old.return_date || ' to ' || v_new.return_date end,
    case when v_old.contact_number <> v_new.contact_number then 'Contact number changed' end,
    case when v_old.email <> v_new.email then 'Email address changed' end);
  if v_changes <> '' then perform private.log_request('request_edited', v_new, v_changes); end if;
  return jsonb_build_object('status', 'ok', 'id', v_new.id, 'code', v_new.code);
end $$;

-- Marks a request as approved. The requests function calls this with the Admin's own sign-in, and
-- emails the requestor only when this call is the one that approved it.
create or replace function public.approve_request(p_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_personnel text := private.require_editor();
  v_request public.requests := private.hold_request(p_id, false);
begin
  if v_request.status <> 'waiting' then return jsonb_build_object('status', 'decided', 'decision', v_request.status); end if;
  update public.requests set status = 'approved', decided_by = v_personnel, decided_at = now() where id = p_id;
  perform private.log_request('request_approved', v_request, v_request.quantity || ' ' || v_request.unit || ' for ' || v_request.requestor);
  return jsonb_build_object('status', 'ok', 'code', v_request.code, 'first_name', v_request.first_name, 'requestor', v_request.requestor,
    'email', v_request.email, 'item_name', v_request.item_name, 'quantity', v_request.quantity, 'unit', v_request.unit, 'return_date', v_request.return_date);
end $$;

create or replace function public.decline_request(p_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_personnel text := private.require_editor();
  v_request public.requests := private.hold_request(p_id, false);
begin
  if v_request.status <> 'waiting' then return jsonb_build_object('status', 'decided', 'decision', v_request.status); end if;
  update public.requests set status = 'declined', decided_by = v_personnel, decided_at = now() where id = p_id;
  perform private.log_request('request_declined', v_request, v_request.quantity || ' ' || v_request.unit || ' for ' || v_request.requestor);
  return jsonb_build_object('status', 'ok', 'code', v_request.code);
end $$;

create or replace function public.archive_request(p_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_personnel text := private.require_editor();
  v_request public.requests := private.hold_request(p_id, false);
begin
  update public.requests set archived_at = now(), archived_by = v_personnel where id = p_id;
  perform private.log_request('request_archived', v_request, 'It was ' || v_request.status || '. Requestor: ' || v_request.requestor);
  return jsonb_build_object('status', 'ok');
end $$;

create or replace function public.restore_request(p_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := private.require_superadmin(); -- Admins can delete, but not restore.
  v_request public.requests := private.hold_request(p_id, true);
begin
  update public.requests set archived_at = null, archived_by = null where id = p_id;
  perform private.log_request('request_restored', v_request, 'It is ' || v_request.status || '. Requestor: ' || v_request.requestor);
  return jsonb_build_object('status', 'ok');
end $$;

revoke all on function private.good_date(date, date), private.name_case(text), private.sentence_case(text), private.mobile(text) from public;
revoke all on function public.store_request(uuid, text, text, text, text, text, text, integer, text, text, date), public.edit_request(bigint, text, text, text, text, text, text, integer, text, text, date) from public, anon;
grant execute on function public.store_request(uuid, text, text, text, text, text, text, integer, text, text, date), public.edit_request(bigint, text, text, text, text, text, text, integer, text, text, date) to authenticated;

/* Backup: the same as in requests.sql, without the columns that are gone. */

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
    select q.code as id, q.item_name, q.quantity, q.unit, q.requestor, q.purpose, to_char(q.return_date, 'YYYY-MM-DD') as return_date,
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
