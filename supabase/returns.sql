-- BFP Logistics Database System: the Return Items page.
-- Run once, after damaged.sql, in the Supabase SQL Editor.
-- A return always belongs to an issued item, so only what is still borrowed can be returned, all of
-- it or part of it. The Super admin and Admins store, edit and delete returns. Users only read the
-- list, and only the Super admin restores. The current stock always follows: storing a return adds
-- its quantity, deleting the record takes it off again, and restoring it adds it back.

-- How many of each issued item came back. The database itself refuses more than was issued.
alter table public.issues add column returned integer not null default 0;
alter table public.issues add constraint returned_in_range check (returned between 0 and quantity);
comment on column public.issues.returned is 'How many were returned. Only the functions change it.';

-- Each return carries the details of what was issued. Correcting the item in Inventory, or the
-- borrower in Issuance, corrects them here too.
alter table public.issues add constraint issues_for_returns unique (id, item_id, serial_number, item_name, unit, borrower);

create table public.returns (
  id            bigint generated always as identity primary key,
  code          text not null unique generated always as ('RET-' || lpad(id::text, greatest(5, char_length(id::text)), '0')) stored,
  issue_id      bigint not null,
  item_id       bigint not null,
  serial_number text not null,
  item_name     text not null,
  unit          text not null,
  borrower      text not null,
  quantity      integer not null check (quantity > 0),
  received_by   text not null,
  returned_by   text not null check (char_length(returned_by) between 1 and 120),
  returned_at   timestamptz not null default now(),
  archived_at   timestamptz,
  archived_by   text,
  request       uuid not null unique,
  constraint returns_issue foreign key (issue_id, item_id, serial_number, item_name, unit, borrower)
    references public.issues (id, item_id, serial_number, item_name, unit, borrower) on update cascade,
  constraint return_archived_by_someone check ((archived_at is null) = (archived_by is null))
);
create index returns_issue_id on public.returns (issue_id);
comment on column public.returns.code is 'The ID people see, such as RET-00001. It is never used twice.';
comment on column public.returns.received_by is 'Who stored it. The name is copied, so it stays if the account is deleted.';
comment on column public.returns.archived_at is 'When it was deleted on the website. Its quantity counts as borrowed again. Empty: it is returned.';
comment on column public.returns.request is 'Made by the page for each form, so sending the same form twice stores it once.';

-- Only approved people can read, and Users do not see the archive. Nobody writes directly.
alter table public.returns enable row level security;
revoke all on public.returns from anon, authenticated;
grant select on public.returns to authenticated;
create policy "Approved people read returns" on public.returns for select to authenticated
  using ((select access from public.profiles where id = (select auth.uid())) in ('admin', 'superadmin')
    or (archived_at is null and (select access from public.profiles where id = (select auth.uid())) = 'user'));

comment on column public.items.stock is 'How many are left: the quantity minus everything damaged or still borrowed. Only the functions change it.';

alter table private.activity drop constraint activity_kind_check;
alter table private.activity add constraint activity_kind_check check (kind in (
  'signed_in', 'locked', 'registered', 'password_changed', 'account_created', 'account_edited', 'account_deleted', 'backup',
  'account_approved', 'account_rejected', 'made_admin', 'made_user',
  'item_stored', 'item_edited', 'item_issued', 'item_archived', 'item_restored', 'issue_edited', 'issue_archived', 'issue_restored',
  'damage_stored', 'damage_edited', 'damage_archived', 'damage_restored',
  'return_stored', 'return_edited', 'return_archived', 'return_restored'));

create function private.log_return(p_kind text, p_return public.returns, p_details text) returns void
language sql security definer set search_path = '' as $$
  insert into private.activity (kind, actor_id, actor, about, details)
  values (p_kind, auth.uid(), coalesce(private.name_of(auth.uid()), 'Unknown'), p_return.item_name || ' (' || p_return.code || ')', p_details);
$$;

-- Stores what a borrower gave back. The first lock is the one every other change to records uses
-- too, so when two people store the same return at once, the second one sees what is still borrowed.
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

-- Finds a return and holds it, what was issued, and the items.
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

-- Corrects a return. When it was for the wrong borrower or item, the first one counts as borrowed again.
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

revoke all on function private.log_return(text, public.returns, text), private.hold_return(bigint, boolean, bigint) from public;
revoke all on function public.store_return(uuid, bigint, integer, text), public.edit_return(bigint, bigint, integer, text), public.archive_return(bigint), public.restore_return(bigint) from public, anon;
grant execute on function public.store_return(uuid, bigint, integer, text), public.edit_return(bigint, bigint, integer, text), public.archive_return(bigint), public.restore_return(bigint) to authenticated;

/* Issuance: the same as in issuance-edit.sql, but it respects what was already returned. */

create or replace function public.edit_issue(p_id bigint, p_item_id bigint, p_quantity integer, p_borrower text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_old public.issues;
  v_new public.issues;
  v_item public.items;
  v_changes text;
begin
  perform private.require_editor();
  v_old := private.hold_issue(p_id, false, p_item_id);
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
  update public.issues set item_id = v_item.id, serial_number = v_item.serial_number, item_name = v_item.name, unit = v_item.unit,
    quantity = p_quantity, borrower = private.tidy(p_borrower)
  where id = p_id returning * into v_new;
  if v_old.item_id = v_new.item_id then
    update public.items set stock = stock + v_old.quantity - v_new.quantity where id = v_new.item_id returning * into v_item;
  else
    update public.items set stock = stock + v_old.quantity where id = v_old.item_id;
    update public.items set stock = stock - v_new.quantity where id = v_new.item_id returning * into v_item;
  end if;
  v_changes := concat_ws('. ',
    case when v_old.item_id <> v_new.item_id then 'Item: ' || v_old.item_name || ', ' || v_old.serial_number || ' to ' || v_new.item_name || ', ' || v_new.serial_number end,
    case when v_old.quantity <> v_new.quantity then 'Quantity: ' || v_old.quantity || ' to ' || v_new.quantity end,
    case when v_old.borrower <> v_new.borrower then 'Borrower: ' || v_old.borrower || ' to ' || v_new.borrower end);
  if v_changes <> '' then perform private.log_issue('issue_edited', v_new, v_changes || '. Current stock: ' || v_item.stock); end if;
  return jsonb_build_object('status', 'ok', 'id', v_new.id, 'code', v_new.code, 'stock', v_item.stock);
end $$;

create or replace function public.archive_issue(p_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_personnel text := private.require_editor();
  v_issue public.issues := private.hold_issue(p_id, false);
  v_stock integer;
begin
  if v_issue.returned > 0 then -- Its returns would be left without an issued item.
    return jsonb_build_object('status', 'has_returns', 'returns',
      (select string_agg(code, ', ' order by id) from public.returns where issue_id = p_id and archived_at is null));
  end if;
  update public.issues set archived_at = now(), archived_by = v_personnel where id = p_id;
  update public.items set stock = stock + v_issue.quantity where id = v_issue.item_id returning stock into v_stock;
  perform private.log_issue('issue_archived', v_issue, v_issue.quantity || ' ' || v_issue.unit || ' back in the stock. Current stock: ' || v_stock);
  return jsonb_build_object('status', 'ok', 'stock', v_stock);
end $$;

/* Backup: the same as in damaged.sql, with a sheet for the returned items. */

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
  v_sheets := v_sheets || json_build_object('name', 'Damaged items', 'rows', coalesce(v_rows, '[]'::json));
  select json_agg(t) into v_rows from (
    select r.code as id, s.code as issuance_id, r.serial_number, r.item_name, r.quantity, r.unit, r.borrower as name_of_borrower,
      r.received_by as name_of_receiver, r.returned_by as name_of_returner,
      to_char(r.returned_at at time zone 'Asia/Manila', 'YYYY-MM-DD HH24:MI:SS') as returned_date,
      case when r.archived_at is null then 'Returned' else 'Archived' end as status, r.archived_by as deleted_by,
      to_char(r.archived_at at time zone 'Asia/Manila', 'YYYY-MM-DD HH24:MI:SS') as date_deleted
    from public.returns r join public.issues s on s.id = r.issue_id order by r.id) t;
  v_sheets := v_sheets || json_build_object('name', 'Returned items', 'rows', coalesce(v_rows, '[]'::json));
  select json_agg(t) into v_rows from (
    select to_char(at at time zone 'Asia/Manila', 'YYYY-MM-DD HH24:MI:SS') as time, kind as activity, actor as done_by, about, details
    from private.activity order by id desc) t;
  v_sheets := v_sheets || json_build_object('name', 'Activity log', 'rows', v_rows);
  for v_table in select tablename from pg_catalog.pg_tables where schemaname = 'public' and tablename not in ('profiles', 'categories', 'items', 'issues', 'damages', 'returns') order by tablename loop
    execute format('select json_agg(t) from public.%I t', v_table) into v_rows;
    v_sheets := v_sheets || json_build_object('name', v_table, 'rows', coalesce(v_rows, '[]'::json));
  end loop;
  return array_to_json(v_sheets);
end $$;
