-- BFP Logistics Database System: the Requested page.
-- Run once, after returns.sql, in the Supabase SQL Editor.
-- Sending a request changes nothing in the stock. Approving it takes its quantity off, together or not
-- at all. Requested keeps its own records and makes none in Issuance. Deleting an approved request puts
-- its quantity back, and restoring it takes it off again. What comes back is stored in Returned. The Super admin and Admins store, edit,
-- approve, decline and delete requests. Only the Super admin restores.

create table public.requests (
  id             bigint generated always as identity primary key,
  code           text not null unique generated always as ('REQ-' || lpad(id::text, greatest(5, char_length(id::text)), '0')) stored,
  first_name     text not null check (char_length(first_name) between 1 and 60),
  middle_name    text check (char_length(middle_name) between 1 and 60),
  surname        text not null check (char_length(surname) between 1 and 60),
  requestor      text not null generated always as (first_name || ' ' || coalesce(middle_name || ' ', '') || surname) stored,
  contact_number text not null check (contact_number ~ '^\+?[0-9 ()-]{7,24}$' and char_length(regexp_replace(contact_number, '\D', '', 'g')) between 7 and 15),
  email          text not null check (char_length(email) <= 190 and email ~ '^[^\s@,;:<>()"\\]+@[^\s@,;:<>()"\\]+\.[^\s@,;:<>()"\\]+$'),
  item_id        bigint not null,
  serial_number  text not null,
  item_name      text not null,
  unit           text not null,
  quantity       integer not null check (quantity > 0),
  purpose        text not null check (char_length(purpose) between 1 and 200),
  return_date    date not null,
  requested_at   timestamptz not null default now(),
  status         text not null default 'waiting' check (status in ('waiting', 'approved', 'declined')),
  returned       integer not null default 0,
  decided_by     text,
  decided_at     timestamptz,
  archived_at    timestamptz,
  archived_by    text,
  request        uuid not null unique,
  -- Correcting the item in Inventory corrects it here too.
  constraint requests_item foreign key (item_id, serial_number, item_name, unit)
    references public.items (id, serial_number, name, unit) on update cascade,
  -- The same room as the other names of people, such as a borrower.
  constraint requestor_fits check (char_length(first_name || ' ' || coalesce(middle_name || ' ', '') || surname) <= 120),
  constraint request_decided_by_someone check ((status = 'waiting') = (decided_at is null) and (decided_at is null) = (decided_by is null)),
  constraint only_approved_returned check (returned between 0 and quantity and (returned = 0 or status = 'approved')),
  constraint request_archived_by_someone check ((archived_at is null) = (archived_by is null))
);
create index requests_item_id on public.requests (item_id);
comment on column public.requests.code is 'The ID people see, such as REQ-00001. It is never used twice.';
comment on column public.requests.status is 'approved: its quantity is off the stock, unless the request is archived.';
comment on column public.requests.returned is 'How many were returned. Only the functions change it.';
comment on column public.requests.decided_by is 'Who approved or declined it. The name is copied, so it stays if the account is deleted.';
comment on column public.requests.request is 'Made by the page for each form, so sending the same form twice stores it once.';

-- Requests hold contact numbers and email addresses, so Users can not read them. Nobody writes directly.
alter table public.requests enable row level security;
revoke all on public.requests from anon, authenticated;
grant select on public.requests to authenticated;
create policy "Admins read requests" on public.requests for select to authenticated
  using ((select access from public.profiles where id = (select auth.uid())) in ('admin', 'superadmin'));

comment on column public.items.stock is 'How many are left: the quantity minus everything damaged, still borrowed or given for an approved request. Only the functions change it.';

alter table private.activity drop constraint activity_kind_check;
alter table private.activity add constraint activity_kind_check check (kind in (
  'signed_in', 'locked', 'registered', 'password_changed', 'account_created', 'account_edited', 'account_deleted', 'backup',
  'account_approved', 'account_rejected', 'made_admin', 'made_user',
  'item_stored', 'item_edited', 'item_issued', 'item_archived', 'item_restored', 'issue_edited', 'issue_archived', 'issue_restored',
  'damage_stored', 'damage_edited', 'damage_archived', 'damage_restored',
  'return_stored', 'return_edited', 'return_archived', 'return_restored',
  'request_stored', 'request_edited', 'request_approved', 'request_declined', 'request_archived', 'request_restored'));

create function private.log_request(p_kind text, p_request public.requests, p_details text) returns void
language sql security definer set search_path = '' as $$
  insert into private.activity (kind, actor_id, actor, about, details)
  values (p_kind, auth.uid(), coalesce(private.name_of(auth.uid()), 'Unknown'), p_request.item_name || ' (' || p_request.code || ')', p_details);
$$;

create function private.today() returns date
language sql stable set search_path = '' as $$ select (now() at time zone 'Asia/Manila')::date $$;

-- The item someone asks for must be in the inventory, with enough of it left right now.
-- Gives null when it is fine.
create function private.request_problem(p_item public.items, p_quantity integer, p_return_date date, p_old_date date default null) returns jsonb
language plpgsql stable set search_path = '' as $$
begin
  if p_item.id is null then raise exception 'not_found' using errcode = 'PT404'; end if;
  if p_quantity > p_item.stock then return jsonb_build_object('status', 'not_enough', 'stock', p_item.stock); end if;
  if p_return_date is distinct from p_old_date and p_return_date not between private.today() and private.today() + 1827 then -- Five years.
    return jsonb_build_object('status', 'bad_date');
  end if;
  return null;
end $$;

create function public.store_request(p_request uuid, p_first text, p_middle text, p_surname text, p_contact text, p_email text,
  p_item_id bigint, p_quantity integer, p_purpose text, p_return_date date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_personnel text := private.require_editor();
  v_item public.items;
  v_new public.requests;
  v_problem jsonb;
begin
  perform pg_advisory_xact_lock(hashtextextended('items', 0));
  -- The same form sent twice counts once.
  select * into v_new from public.requests where request = p_request;
  if v_new.id is null then
    select * into v_item from public.items where id = p_item_id and archived_at is null for update;
    v_problem := private.request_problem(v_item, p_quantity, p_return_date);
    if v_problem is not null then return v_problem; end if;
    insert into public.requests (request, first_name, middle_name, surname, contact_number, email, item_id, serial_number, item_name, unit, quantity, purpose, return_date)
    values (p_request, private.tidy(p_first), private.tidy(p_middle), private.tidy(p_surname), private.tidy(p_contact), trim(p_email),
      v_item.id, v_item.serial_number, v_item.name, v_item.unit, p_quantity, private.tidy(p_purpose), p_return_date)
    returning * into v_new;
    perform private.log_request('request_stored', v_new, v_new.quantity || ' ' || v_new.unit || ' for ' || v_new.requestor);
  end if;
  return jsonb_build_object('status', 'ok') || (to_jsonb(v_new) - array['status', 'request']);
end $$;

-- Finds a request and holds it. The first lock is the one every other change to records uses too.
create function private.hold_request(p_id bigint, p_archived boolean) returns public.requests
language plpgsql security definer set search_path = '' as $$
declare v_request public.requests;
begin
  perform pg_advisory_xact_lock(hashtextextended('items', 0));
  select * into v_request from public.requests where id = p_id and (archived_at is not null) = p_archived for update;
  if v_request.id is null then raise exception 'not_found' using errcode = 'PT404'; end if;
  return v_request;
end $$;

-- Only a request that still waits can be corrected.
create function public.edit_request(p_id bigint, p_first text, p_middle text, p_surname text, p_contact text, p_email text,
  p_item_id bigint, p_quantity integer, p_purpose text, p_return_date date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_personnel text := private.require_editor();
  v_old public.requests := private.hold_request(p_id, false);
  v_new public.requests;
  v_item public.items;
  v_problem jsonb;
  v_changes text;
begin
  if v_old.status <> 'waiting' then return jsonb_build_object('status', 'decided', 'decision', v_old.status); end if;
  select * into v_item from public.items where id = p_item_id and archived_at is null for update;
  v_problem := private.request_problem(v_item, p_quantity, p_return_date, v_old.return_date);
  if v_problem is not null then return v_problem; end if;
  update public.requests set first_name = private.tidy(p_first), middle_name = private.tidy(p_middle), surname = private.tidy(p_surname),
    contact_number = private.tidy(p_contact), email = trim(p_email), item_id = v_item.id, serial_number = v_item.serial_number,
    item_name = v_item.name, unit = v_item.unit, quantity = p_quantity, purpose = private.tidy(p_purpose), return_date = p_return_date
  where id = p_id returning * into v_new;
  v_changes := concat_ws('. ',
    case when v_old.item_id <> v_new.item_id then 'Item: ' || v_old.item_name || ', ' || v_old.serial_number || ' to ' || v_new.item_name || ', ' || v_new.serial_number end,
    case when v_old.quantity <> v_new.quantity then 'Quantity: ' || v_old.quantity || ' to ' || v_new.quantity end,
    case when v_old.requestor <> v_new.requestor then 'Requestor: ' || v_old.requestor || ' to ' || v_new.requestor end,
    case when v_old.purpose <> v_new.purpose then 'Purpose: ' || v_old.purpose || ' to ' || v_new.purpose end,
    case when v_old.return_date <> v_new.return_date then 'Return date: ' || v_old.return_date || ' to ' || v_new.return_date end,
    case when v_old.contact_number <> v_new.contact_number then 'Contact number changed' end,
    case when v_old.email <> v_new.email then 'Email address changed' end);
  if v_changes <> '' then perform private.log_request('request_edited', v_new, v_changes); end if;
  return jsonb_build_object('status', 'ok', 'id', v_new.id, 'code', v_new.code);
end $$;

-- Approves a request and takes its quantity off the stock, together or not at all. The requests function
-- calls this with the Admin's own sign-in, and emails the requestor only when this call is the one that approved it.
create function public.approve_request(p_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_personnel text := private.require_editor();
  v_request public.requests := private.hold_request(p_id, false);
  v_item public.items;
begin
  if v_request.status <> 'waiting' then return jsonb_build_object('status', 'decided', 'decision', v_request.status); end if;
  select * into v_item from public.items where id = v_request.item_id for update;
  if v_item.archived_at is not null then return jsonb_build_object('status', 'item_archived'); end if;
  if v_request.quantity > v_item.stock then return jsonb_build_object('status', 'not_enough', 'stock', v_item.stock); end if;
  update public.requests set status = 'approved', decided_by = v_personnel, decided_at = now() where id = p_id;
  update public.items set stock = stock - v_request.quantity where id = v_item.id returning * into v_item;
  perform private.log_request('request_approved', v_request, v_request.quantity || ' ' || v_request.unit || ' for ' || v_request.requestor || '. Current stock: ' || v_item.stock);
  return jsonb_build_object('status', 'ok', 'code', v_request.code, 'stock', v_item.stock,
    'first_name', v_request.first_name, 'requestor', v_request.requestor, 'email', v_request.email, 'item_name', v_request.item_name,
    'quantity', v_request.quantity, 'unit', v_request.unit, 'return_date', v_request.return_date);
end $$;

create function public.decline_request(p_id bigint) returns jsonb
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

create function public.archive_request(p_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_personnel text := private.require_editor();
  v_request public.requests := private.hold_request(p_id, false);
  v_stock integer;
begin
  if v_request.returned > 0 then -- Its returns would be left without a request.
    return jsonb_build_object('status', 'has_returns', 'returns',
      (select string_agg(code, ', ' order by id) from public.returns where request_id = p_id and archived_at is null));
  end if;
  update public.requests set archived_at = now(), archived_by = v_personnel where id = p_id;
  update public.items set stock = stock + case when v_request.status = 'approved' then v_request.quantity else 0 end
  where id = v_request.item_id returning stock into v_stock;
  perform private.log_request('request_archived', v_request, 'It was ' || v_request.status || '. Requestor: ' || v_request.requestor
    || case when v_request.status = 'approved' then '. ' || v_request.quantity || ' ' || v_request.unit || ' back in the stock. Current stock: ' || v_stock else '' end);
  return jsonb_build_object('status', 'ok', 'stock', v_stock);
end $$;

create function public.restore_request(p_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := private.require_superadmin(); -- Admins can delete, but not restore.
  v_request public.requests := private.hold_request(p_id, true);
  v_takes integer := case when v_request.status = 'approved' then v_request.quantity else 0 end;
  v_stock integer;
begin
  select stock into v_stock from public.items where id = v_request.item_id for update;
  if v_takes > v_stock then return jsonb_build_object('status', 'not_enough', 'stock', v_stock); end if; -- Someone else got it meanwhile.
  update public.requests set archived_at = null, archived_by = null where id = p_id;
  update public.items set stock = stock - v_takes where id = v_request.item_id returning stock into v_stock;
  perform private.log_request('request_restored', v_request, 'It is ' || v_request.status || '. Requestor: ' || v_request.requestor
    || case when v_takes > 0 then '. ' || v_takes || ' ' || v_request.unit || ' taken off the stock. Current stock: ' || v_stock else '' end);
  return jsonb_build_object('status', 'ok', 'stock', v_stock);
end $$;

revoke all on function private.log_request(text, public.requests, text), private.today(), private.request_problem(public.items, integer, date, date), private.hold_request(bigint, boolean) from public;
revoke all on function public.store_request(uuid, text, text, text, text, text, bigint, integer, text, date), public.edit_request(bigint, text, text, text, text, text, bigint, integer, text, date),
  public.approve_request(bigint), public.decline_request(bigint), public.archive_request(bigint), public.restore_request(bigint) from public, anon;
grant execute on function public.store_request(uuid, text, text, text, text, text, bigint, integer, text, date), public.edit_request(bigint, text, text, text, text, text, bigint, integer, text, date),
  public.approve_request(bigint), public.decline_request(bigint), public.archive_request(bigint), public.restore_request(bigint) to authenticated;

/* Returned: the same as in returns.sql, but what was given for an approved request can come back too.
   The requestor is then the borrower. */

-- Each return belongs to an issued item or to an approved request, never both.
alter table public.requests add constraint requests_for_returns unique (id, item_id, serial_number, item_name, unit, requestor);
alter table public.returns alter column issue_id drop not null;
alter table public.returns add column request_id bigint;
alter table public.returns add constraint returns_request foreign key (request_id, item_id, serial_number, item_name, unit, borrower)
  references public.requests (id, item_id, serial_number, item_name, unit, requestor) on update cascade;
alter table public.returns add constraint return_of_one_record check (num_nonnulls(issue_id, request_id) = 1);
create index returns_request_id on public.returns (request_id);
comment on column public.returns.request_id is 'The approved request it was given for. Empty when it was issued in Issuance.';
comment on column public.returns.request is 'Made by the page for each form, so sending the same form twice stores it once. Not a request in Requested.';

-- Everything that was given out, from both pages.
create view private.given with (security_invoker = true) as
  select id as issue_id, null::bigint as request_id, code, item_id, serial_number, item_name, unit, borrower, quantity, returned, archived_at from public.issues
  union all
  select null, id, code, item_id, serial_number, item_name, unit, requestor, quantity, returned, archived_at from public.requests where status = 'approved';

create function private.find_given(p_issue_id bigint, p_request_id bigint) returns private.given
language plpgsql stable set search_path = '' as $$
declare v_given private.given;
begin
  if num_nonnulls(p_issue_id, p_request_id) <> 1 then raise exception 'not_found' using errcode = 'PT404'; end if;
  select * into v_given from private.given where issue_id = p_issue_id or request_id = p_request_id;
  if v_given.code is null then raise exception 'not_found' using errcode = 'PT404'; end if;
  return v_given;
end $$;

create function private.count_returned(p_return public.returns, p_quantity integer) returns void
language sql set search_path = '' as $$
  update public.issues set returned = returned + p_quantity where id = p_return.issue_id;
  update public.requests set returned = returned + p_quantity where id = p_return.request_id;
$$;

drop function public.store_return(uuid, bigint, integer, text);
create function public.store_return(p_request uuid, p_issue_id bigint, p_quantity integer, p_returner text, p_request_id bigint default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_personnel text := private.require_editor();
  v_given private.given;
  v_return public.returns;
  v_stock integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('items', 0));
  -- The same form sent twice counts once.
  select * into v_return from public.returns where request = p_request;
  if v_return.id is null then
    v_given := private.find_given(p_issue_id, p_request_id);
    if v_given.archived_at is not null then raise exception 'not_found' using errcode = 'PT404'; end if;
    if p_quantity > v_given.quantity - v_given.returned then
      return jsonb_build_object('status', 'too_many', 'borrowed', v_given.quantity - v_given.returned);
    end if;
    insert into public.returns (request, issue_id, request_id, item_id, serial_number, item_name, unit, borrower, quantity, received_by, returned_by)
    values (p_request, v_given.issue_id, v_given.request_id, v_given.item_id, v_given.serial_number, v_given.item_name, v_given.unit, v_given.borrower, p_quantity, v_personnel, private.tidy(p_returner))
    returning * into v_return;
    perform private.count_returned(v_return, p_quantity);
    update public.items set stock = stock + p_quantity where id = v_given.item_id returning stock into v_stock;
    perform private.log_return('return_stored', v_return, v_return.quantity || ' ' || v_return.unit || ' of ' || v_given.code || ', borrowed by ' || v_return.borrower || ', brought back by ' || v_return.returned_by || '. Current stock: ' || v_stock);
  else
    select stock into v_stock from public.items where id = v_return.item_id;
  end if;
  return jsonb_build_object('status', 'ok', 'stock', v_stock, 'id', v_return.id, 'code', v_return.code,
    'serial_number', v_return.serial_number, 'item_name', v_return.item_name, 'quantity', v_return.quantity, 'unit', v_return.unit,
    'borrower', v_return.borrower, 'received_by', v_return.received_by, 'returned_by', v_return.returned_by, 'returned_at', v_return.returned_at);
end $$;

-- Finds a return and holds the items. The first lock is the one every other change to records uses,
-- so what was given out can't change meanwhile. Issuing holds only the item.
drop function public.edit_return(bigint, bigint, integer, text), public.archive_return(bigint), public.restore_return(bigint), private.hold_return(bigint, boolean, bigint);
create function private.hold_return(p_id bigint, p_archived boolean, p_other_item bigint default null) returns public.returns
language plpgsql security definer set search_path = '' as $$
declare v_return public.returns;
begin
  perform pg_advisory_xact_lock(hashtextextended('items', 0));
  select * into v_return from public.returns where id = p_id and (archived_at is not null) = p_archived for update;
  if v_return.id is null then raise exception 'not_found' using errcode = 'PT404'; end if;
  perform 1 from public.items where id in (v_return.item_id, p_other_item) order by id for update;
  return v_return;
end $$;

create function public.edit_return(p_id bigint, p_issue_id bigint, p_quantity integer, p_returner text, p_request_id bigint default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_personnel text := private.require_editor();
  v_given private.given := private.find_given(p_issue_id, p_request_id);
  v_old public.returns := private.hold_return(p_id, false, v_given.item_id);
  v_new public.returns;
  v_same boolean;
  v_borrowed integer;
  v_stock integer;
  v_changes text;
begin
  v_given := private.find_given(p_issue_id, p_request_id); -- Again, now that nobody else can change it.
  if v_given.archived_at is not null then raise exception 'not_found' using errcode = 'PT404'; end if;
  v_same := (v_given.issue_id, v_given.request_id) is not distinct from (v_old.issue_id, v_old.request_id);
  v_borrowed := v_given.quantity - v_given.returned + case when v_same then v_old.quantity else 0 end;
  if p_quantity > v_borrowed then
    return jsonb_build_object('status', 'too_many', 'borrowed', v_borrowed);
  end if;
  -- What came back may be issued to someone else, or damaged, by now. Then it can't be taken off the stock.
  select stock into v_stock from public.items where id = v_old.item_id;
  if v_old.quantity - v_stock > (case when v_given.item_id = v_old.item_id then p_quantity else 0 end) then
    return jsonb_build_object('status', 'used_again', 'same_item', v_given.item_id = v_old.item_id, 'least', v_old.quantity - v_stock);
  end if;
  update public.returns set issue_id = v_given.issue_id, request_id = v_given.request_id, item_id = v_given.item_id, serial_number = v_given.serial_number,
    item_name = v_given.item_name, unit = v_given.unit, borrower = v_given.borrower, quantity = p_quantity, returned_by = private.tidy(p_returner)
  where id = p_id returning * into v_new;
  perform private.count_returned(v_old, -v_old.quantity);
  perform private.count_returned(v_new, v_new.quantity);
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
    case when not v_same then 'Now for ' || v_given.code end,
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
  if v_return.quantity > v_stock then -- It was given out again, or damaged, meanwhile.
    return jsonb_build_object('status', 'not_enough', 'stock', v_stock);
  end if;
  update public.returns set archived_at = now(), archived_by = v_personnel where id = p_id;
  perform private.count_returned(v_return, -v_return.quantity);
  update public.items set stock = stock - v_return.quantity where id = v_return.item_id returning stock into v_stock;
  perform private.log_return('return_archived', v_return, v_return.quantity || ' ' || v_return.unit || ' borrowed again by ' || v_return.borrower || '. Current stock: ' || v_stock);
  return jsonb_build_object('status', 'ok', 'stock', v_stock);
end $$;

create function public.restore_return(p_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := private.require_superadmin(); -- Admins can delete, but not restore.
  v_return public.returns := private.hold_return(p_id, true);
  v_given private.given := private.find_given(v_return.issue_id, v_return.request_id);
  v_stock integer;
begin
  if v_given.archived_at is not null then -- The issued item, or the request, is in the archive too.
    return jsonb_build_object('status', 'issue_archived', 'code', v_given.code);
  end if;
  if v_return.quantity > v_given.quantity - v_given.returned then -- It was stored again meanwhile.
    return jsonb_build_object('status', 'too_many', 'borrowed', v_given.quantity - v_given.returned);
  end if;
  update public.returns set archived_at = null, archived_by = null where id = p_id;
  perform private.count_returned(v_return, v_return.quantity);
  update public.items set stock = stock + v_return.quantity where id = v_return.item_id returning stock into v_stock;
  perform private.log_return('return_restored', v_return, v_return.quantity || ' ' || v_return.unit || ' back in the stock. Current stock: ' || v_stock);
  return jsonb_build_object('status', 'ok', 'stock', v_stock);
end $$;

revoke all on private.given from public;
revoke all on function private.find_given(bigint, bigint), private.count_returned(public.returns, integer), private.hold_return(bigint, boolean, bigint) from public;
revoke all on function public.store_return(uuid, bigint, integer, text, bigint), public.edit_return(bigint, bigint, integer, text, bigint), public.archive_return(bigint), public.restore_return(bigint) from public, anon;
grant execute on function public.store_return(uuid, bigint, integer, text, bigint), public.edit_return(bigint, bigint, integer, text, bigint), public.archive_return(bigint), public.restore_return(bigint) to authenticated;

/* Backup: the same as in returns.sql, with a sheet for the requests and the shorter page names. */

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
    select r.code as id, s.code as issuance_id, q.code as request_id, r.serial_number, r.item_name, r.quantity, r.unit, r.borrower as name_of_borrower,
      r.received_by as name_of_receiver, r.returned_by as name_of_returner,
      to_char(r.returned_at at time zone 'Asia/Manila', 'YYYY-MM-DD HH24:MI:SS') as returned_date,
      case when r.archived_at is null then 'Returned' else 'Archived' end as status, r.archived_by as deleted_by,
      to_char(r.archived_at at time zone 'Asia/Manila', 'YYYY-MM-DD HH24:MI:SS') as date_deleted
    from public.returns r left join public.issues s on s.id = r.issue_id left join public.requests q on q.id = r.request_id order by r.id) t;
  v_sheets := v_sheets || json_build_object('name', 'Returned', 'rows', coalesce(v_rows, '[]'::json));
  select json_agg(t) into v_rows from (
    select q.code as id, q.serial_number, q.item_name, q.quantity, q.unit, q.returned as already_returned, q.requestor, q.purpose, to_char(q.return_date, 'YYYY-MM-DD') as return_date,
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
