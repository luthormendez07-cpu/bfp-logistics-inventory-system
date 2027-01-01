-- BFP Logistics Database System: the archive, and items numbered INV-00001 and up.
-- Run once, after inventory.sql, in the Supabase SQL Editor.
-- Deleting an item only moves it to the archive. Nothing is erased, and what was
-- issued stays linked to it. Admins can see the archive,
-- but only the Super admin can restore an item.

-- The ID people see. It follows the item's own number, so it is never used twice.
alter table public.items add column code text not null unique generated always as (
  'INV-' || lpad(id::text, greatest(5, char_length(id::text)), '0')) stored;
-- Every field is required now, the serial number too.
alter table public.items alter column serial_number set not null;

alter table public.items add column archived_at timestamptz;
alter table public.items add column archived_by text;
alter table public.items add constraint archived_by_someone check ((archived_at is null) = (archived_by is null));
comment on column public.items.archived_at is 'When it was deleted on the website. Empty: it is in the inventory.';

-- Users do not see the archive.
drop policy "Approved people read items" on public.items;
create policy "Approved people read items" on public.items for select to authenticated
  using ((select access from public.profiles where id = (select auth.uid())) in ('admin', 'superadmin')
    or (archived_at is null and (select access from public.profiles where id = (select auth.uid())) = 'user'));

alter table private.activity drop constraint activity_kind_check;
alter table private.activity add constraint activity_kind_check check (kind in (
  'signed_in', 'locked', 'registered', 'password_changed', 'account_created', 'account_edited', 'account_deleted', 'backup',
  'account_approved', 'account_rejected', 'made_admin', 'made_user',
  'item_stored', 'item_edited', 'item_issued', 'item_archived', 'item_restored'));

create or replace function private.log_item(p_kind text, p_item public.items, p_details text) returns void
language sql security definer set search_path = '' as $$
  insert into private.activity (kind, actor_id, actor, about, details)
  values (p_kind, auth.uid(), coalesce(private.name_of(auth.uid()), 'Unknown'), p_item.name || ' (' || p_item.code || ')', p_details);
$$;

/* Delete and restore */

create function public.archive_item(p_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_personnel text := private.require_editor();
  v_item public.items;
begin
  update public.items set archived_at = now(), archived_by = v_personnel
  where id = p_id and archived_at is null returning * into v_item;
  if v_item.id is null then raise exception 'not_found' using errcode = 'PT404'; end if;
  perform private.log_item('item_archived', v_item, 'Current stock: ' || v_item.stock || ' ' || v_item.unit);
end $$;

create function public.restore_item(p_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare v_item public.items;
begin
  perform private.require_superadmin(); -- Admins can delete, but not restore.
  update public.items set archived_at = null, archived_by = null
  where id = p_id and archived_at is not null returning * into v_item;
  if v_item.id is null then raise exception 'not_found' using errcode = 'PT404'; end if;
  perform private.log_item('item_restored', v_item, 'Current stock: ' || v_item.stock || ' ' || v_item.unit);
end $$;

/* The same as in inventory.sql, but they leave archived items alone and use the new ID. */

create or replace function public.store_item(p_request uuid, p_serial text, p_name text, p_quantity integer, p_unit text, p_category text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_personnel text := private.require_editor();
  v_serial text := private.tidy(p_serial);
  v_item public.items;
begin
  -- One at a time, so two people cannot store the same serial number.
  perform pg_advisory_xact_lock(hashtextextended('items', 0));
  select * into v_item from public.items where request = p_request;
  if v_item.id is not null then return jsonb_build_object('status', 'ok', 'id', v_item.id, 'code', v_item.code); end if;
  select * into v_item from public.items where lower(serial_number) = lower(v_serial);
  if v_item.id is not null then
    return jsonb_build_object('status', 'serial_used', 'code', v_item.code, 'name', v_item.name, 'archived', v_item.archived_at is not null);
  end if;
  insert into public.items (request, serial_number, name, quantity, unit, category, stock, personnel)
  values (p_request, v_serial, private.tidy(p_name), p_quantity, private.tidy(p_unit), p_category, p_quantity, v_personnel)
  returning * into v_item;
  perform private.log_item('item_stored', v_item, concat_ws('. ', v_item.quantity || ' ' || v_item.unit, 'Category: ' || v_item.category, 'Serial number: ' || v_item.serial_number));
  return jsonb_build_object('status', 'ok', 'id', v_item.id, 'code', v_item.code);
end $$;

create or replace function public.edit_item(p_id bigint, p_serial text, p_name text, p_quantity integer, p_unit text, p_category text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_serial text := private.tidy(p_serial);
  v_old public.items;
  v_new public.items;
  v_other public.items;
  v_changes text;
begin
  perform private.require_editor();
  perform pg_advisory_xact_lock(hashtextextended('items', 0));
  select * into v_old from public.items where id = p_id and archived_at is null for update;
  if v_old.id is null then raise exception 'not_found' using errcode = 'PT404'; end if;
  select * into v_other from public.items where lower(serial_number) = lower(v_serial) and id <> p_id;
  if v_other.id is not null then
    return jsonb_build_object('status', 'serial_used', 'code', v_other.code, 'name', v_other.name, 'archived', v_other.archived_at is not null);
  end if;
  if p_quantity < v_old.quantity - v_old.stock then
    return jsonb_build_object('status', 'below_issued', 'issued', v_old.quantity - v_old.stock);
  end if;
  update public.items set
    serial_number = v_serial, name = private.tidy(p_name), quantity = p_quantity, stock = p_quantity - (v_old.quantity - v_old.stock),
    unit = private.tidy(p_unit), category = p_category
  where id = p_id returning * into v_new;
  v_changes := concat_ws('. ',
    case when v_old.name <> v_new.name then 'Name: ' || v_old.name || ' to ' || v_new.name end,
    case when v_old.serial_number <> v_new.serial_number then 'Serial number: ' || v_old.serial_number || ' to ' || v_new.serial_number end,
    case when v_old.quantity <> v_new.quantity then 'Quantity: ' || v_old.quantity || ' to ' || v_new.quantity || ', current stock: ' || v_old.stock || ' to ' || v_new.stock end,
    case when v_old.unit <> v_new.unit then 'Unit: ' || v_old.unit || ' to ' || v_new.unit end,
    case when v_old.category <> v_new.category then 'Category: ' || v_old.category || ' to ' || v_new.category end);
  if v_changes <> '' then perform private.log_item('item_edited', v_new, v_changes); end if;
  return jsonb_build_object('status', 'ok', 'id', p_id, 'code', v_new.code);
end $$;

-- Not used by the website yet. It is for the Issuance page.
create or replace function public.issue_item(p_request uuid, p_id bigint, p_quantity integer, p_received_by text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_personnel text := private.require_editor();
  v_item public.items;
  v_issue public.issues;
begin
  select * into v_item from public.items where id = p_id and archived_at is null for update;
  if v_item.id is null then raise exception 'not_found' using errcode = 'PT404'; end if;
  if exists (select 1 from public.issues where request = p_request) then
    return jsonb_build_object('status', 'ok', 'stock', v_item.stock);
  end if;
  if p_quantity > v_item.stock then
    return jsonb_build_object('status', 'not_enough', 'stock', v_item.stock);
  end if;
  insert into public.issues (request, item_id, quantity, received_by, issued_by)
  values (p_request, p_id, p_quantity, private.tidy(p_received_by), v_personnel) returning * into v_issue;
  update public.items set stock = stock - p_quantity where id = p_id returning * into v_item;
  perform private.log_item('item_issued', v_item, v_issue.quantity || ' ' || v_item.unit || ' to ' || v_issue.received_by || '. Current stock: ' || v_item.stock);
  return jsonb_build_object('status', 'ok', 'stock', v_item.stock);
end $$;

-- The same as in inventory.sql, with archived items marked as archived.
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
    select s.id, i.code as item_id, i.name as item_name, i.serial_number, s.quantity, i.unit, s.received_by, s.issued_by,
      to_char(s.issued_at at time zone 'Asia/Manila', 'YYYY-MM-DD HH24:MI:SS') as issued
    from public.issues s join public.items i on i.id = s.item_id order by s.id) t;
  v_sheets := v_sheets || json_build_object('name', 'Issued items', 'rows', coalesce(v_rows, '[]'::json));
  select json_agg(t) into v_rows from (
    select to_char(at at time zone 'Asia/Manila', 'YYYY-MM-DD HH24:MI:SS') as time, kind as activity, actor as done_by, about, details
    from private.activity order by id desc) t;
  v_sheets := v_sheets || json_build_object('name', 'Activity log', 'rows', v_rows);
  for v_table in select tablename from pg_catalog.pg_tables where schemaname = 'public' and tablename not in ('profiles', 'categories', 'items', 'issues') order by tablename loop
    execute format('select json_agg(t) from public.%I t', v_table) into v_rows;
    v_sheets := v_sheets || json_build_object('name', v_table, 'rows', coalesce(v_rows, '[]'::json));
  end loop;
  return array_to_json(v_sheets);
end $$;

revoke all on function public.archive_item(bigint), public.restore_item(bigint) from public, anon;
grant execute on function public.archive_item(bigint), public.restore_item(bigint) to authenticated;
