-- BFP Logistics Database System: the Damaged Items page.
-- Run once, after issuance-edit.sql, in the Supabase SQL Editor.
-- The Super admin and Admins store, edit and delete damaged items. Users only read the list, and
-- only the Super admin restores. The current stock always follows: storing takes the quantity off,
-- deleting the record gives it back, and restoring it takes it off again.

-- Each record carries the item's details, so Users can still read them after the item is
-- archived. Correcting the item in Inventory corrects them here too.
alter table public.items add constraint items_for_damages unique (id, serial_number, name, unit, category);

create table public.damages (
  id            bigint generated always as identity primary key,
  code          text not null unique generated always as ('DAM-' || lpad(id::text, greatest(5, char_length(id::text)), '0')) stored,
  item_id       bigint not null,
  serial_number text not null,
  item_name     text not null,
  unit          text not null,
  category      text not null,
  quantity      integer not null check (quantity > 0),
  remarks       text not null check (char_length(remarks) between 1 and 200),
  checked_by    text not null,
  checked_at    timestamptz not null default now(),
  archived_at   timestamptz,
  archived_by   text,
  request       uuid not null unique,
  constraint damages_item foreign key (item_id, serial_number, item_name, unit, category)
    references public.items (id, serial_number, name, unit, category) on update cascade,
  constraint damage_archived_by_someone check ((archived_at is null) = (archived_by is null))
);
create index damages_item_id on public.damages (item_id);
comment on column public.damages.code is 'The ID people see, such as DAM-00001. It is never used twice.';
comment on column public.damages.checked_by is 'Who stored it. The name is copied, so it stays if the account is deleted.';
comment on column public.damages.archived_at is 'When it was deleted on the website. Its quantity is back in the stock. Empty: it is damaged.';
comment on column public.damages.request is 'Made by the page for each form, so sending the same form twice stores it once.';

-- Only approved people can read, and Users do not see the archive. Nobody writes directly.
alter table public.damages enable row level security;
revoke all on public.damages from anon, authenticated;
grant select on public.damages to authenticated;
create policy "Approved people read damages" on public.damages for select to authenticated
  using ((select access from public.profiles where id = (select auth.uid())) in ('admin', 'superadmin')
    or (archived_at is null and (select access from public.profiles where id = (select auth.uid())) = 'user'));

comment on column public.items.stock is 'How many are left: the quantity minus everything issued or damaged. Only the functions change it.';

alter table private.activity drop constraint activity_kind_check;
alter table private.activity add constraint activity_kind_check check (kind in (
  'signed_in', 'locked', 'registered', 'password_changed', 'account_created', 'account_edited', 'account_deleted', 'backup',
  'account_approved', 'account_rejected', 'made_admin', 'made_user',
  'item_stored', 'item_edited', 'item_issued', 'item_archived', 'item_restored', 'issue_edited', 'issue_archived', 'issue_restored',
  'damage_stored', 'damage_edited', 'damage_archived', 'damage_restored'));

create function private.log_damage(p_kind text, p_damage public.damages, p_details text) returns void
language sql security definer set search_path = '' as $$
  insert into private.activity (kind, actor_id, actor, about, details)
  values (p_kind, auth.uid(), coalesce(private.name_of(auth.uid()), 'Unknown'), p_damage.item_name || ' (' || p_damage.code || ')', p_details);
$$;

-- Stores some of an item as damaged. The item is held until this is done, so when two people
-- take from it at once, the second one sees what the first one left.
create function public.store_damage(p_request uuid, p_id bigint, p_quantity integer, p_remarks text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_personnel text := private.require_editor();
  v_item public.items;
  v_damage public.damages;
begin
  select * into v_item from public.items where id = p_id for update;
  -- The same form sent twice counts once.
  select * into v_damage from public.damages where request = p_request;
  if v_damage.id is null then
    if v_item.id is null or v_item.archived_at is not null then
      raise exception 'not_found' using errcode = 'PT404';
    end if;
    if p_quantity > v_item.stock then
      return jsonb_build_object('status', 'not_enough', 'stock', v_item.stock);
    end if;
    insert into public.damages (request, item_id, serial_number, item_name, unit, category, quantity, remarks, checked_by)
    values (p_request, v_item.id, v_item.serial_number, v_item.name, v_item.unit, v_item.category, p_quantity, private.tidy(p_remarks), v_personnel)
    returning * into v_damage;
    update public.items set stock = stock - p_quantity where id = p_id returning * into v_item;
    perform private.log_damage('damage_stored', v_damage, v_damage.quantity || ' ' || v_damage.unit || '. Remarks: ' || v_damage.remarks || '. Current stock: ' || v_item.stock);
  end if;
  return jsonb_build_object('status', 'ok', 'stock', v_item.stock, 'id', v_damage.id, 'code', v_damage.code,
    'serial_number', v_damage.serial_number, 'item_name', v_damage.item_name, 'quantity', v_damage.quantity, 'unit', v_damage.unit,
    'category', v_damage.category, 'remarks', v_damage.remarks, 'checked_by', v_damage.checked_by, 'checked_at', v_damage.checked_at);
end $$;

-- Finds a record and holds it and its item. The first lock is the one edit_item uses too, so
-- two changes never wait for each other.
create function private.hold_damage(p_id bigint, p_archived boolean, p_other_item bigint default null) returns public.damages
language plpgsql security definer set search_path = '' as $$
declare v_damage public.damages;
begin
  perform pg_advisory_xact_lock(hashtextextended('items', 0));
  select * into v_damage from public.damages where id = p_id and (archived_at is not null) = p_archived for update;
  if v_damage.id is null then raise exception 'not_found' using errcode = 'PT404'; end if;
  perform 1 from public.items where id in (v_damage.item_id, p_other_item) order by id for update;
  return v_damage;
end $$;

-- Corrects a record. When it was the wrong item, the first item gets its stock back.
create function public.edit_damage(p_id bigint, p_item_id bigint, p_quantity integer, p_remarks text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_old public.damages;
  v_new public.damages;
  v_item public.items;
  v_changes text;
begin
  perform private.require_editor();
  v_old := private.hold_damage(p_id, false, p_item_id);
  -- The item it already has may be archived meanwhile. Another one must be in the inventory.
  select * into v_item from public.items where id = p_item_id and (archived_at is null or id = v_old.item_id);
  if v_item.id is null then raise exception 'not_found' using errcode = 'PT404'; end if;
  if v_item.id = v_old.item_id then v_item.stock := v_item.stock + v_old.quantity; end if;
  if p_quantity > v_item.stock then
    return jsonb_build_object('status', 'not_enough', 'stock', v_item.stock);
  end if;
  update public.damages set item_id = v_item.id, serial_number = v_item.serial_number, item_name = v_item.name, unit = v_item.unit, category = v_item.category,
    quantity = p_quantity, remarks = private.tidy(p_remarks)
  where id = p_id returning * into v_new;
  update public.items set stock = stock + v_old.quantity where id = v_old.item_id;
  update public.items set stock = stock - v_new.quantity where id = v_new.item_id returning * into v_item;
  v_changes := concat_ws('. ',
    case when v_old.item_id <> v_new.item_id then 'Item: ' || v_old.item_name || ', ' || v_old.serial_number || ' to ' || v_new.item_name || ', ' || v_new.serial_number end,
    case when v_old.quantity <> v_new.quantity then 'Quantity: ' || v_old.quantity || ' to ' || v_new.quantity end,
    case when v_old.remarks <> v_new.remarks then 'Remarks: ' || v_old.remarks || ' to ' || v_new.remarks end);
  if v_changes <> '' then perform private.log_damage('damage_edited', v_new, v_changes || '. Current stock: ' || v_item.stock); end if;
  return jsonb_build_object('status', 'ok', 'id', v_new.id, 'code', v_new.code, 'stock', v_item.stock);
end $$;

create function public.archive_damage(p_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_personnel text := private.require_editor();
  v_damage public.damages := private.hold_damage(p_id, false);
  v_stock integer;
begin
  update public.damages set archived_at = now(), archived_by = v_personnel where id = p_id;
  update public.items set stock = stock + v_damage.quantity where id = v_damage.item_id returning stock into v_stock;
  perform private.log_damage('damage_archived', v_damage, v_damage.quantity || ' ' || v_damage.unit || ' back in the stock. Current stock: ' || v_stock);
  return jsonb_build_object('status', 'ok', 'stock', v_stock);
end $$;

create function public.restore_damage(p_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := private.require_superadmin(); -- Admins can delete, but not restore.
  v_damage public.damages := private.hold_damage(p_id, true);
  v_stock integer;
begin
  select stock into v_stock from public.items where id = v_damage.item_id;
  if v_damage.quantity > v_stock then -- It was issued or damaged meanwhile.
    return jsonb_build_object('status', 'not_enough', 'stock', v_stock);
  end if;
  update public.damages set archived_at = null, archived_by = null where id = p_id;
  update public.items set stock = stock - v_damage.quantity where id = v_damage.item_id returning stock into v_stock;
  perform private.log_damage('damage_restored', v_damage, v_damage.quantity || ' ' || v_damage.unit || ' taken off the stock. Current stock: ' || v_stock);
  return jsonb_build_object('status', 'ok', 'stock', v_stock);
end $$;

revoke all on function private.log_damage(text, public.damages, text), private.hold_damage(bigint, boolean, bigint) from public;
revoke all on function public.store_damage(uuid, bigint, integer, text), public.edit_damage(bigint, bigint, integer, text), public.archive_damage(bigint), public.restore_damage(bigint) from public, anon;
grant execute on function public.store_damage(uuid, bigint, integer, text), public.edit_damage(bigint, bigint, integer, text), public.archive_damage(bigint), public.restore_damage(bigint) to authenticated;

/* Backup: the same as in issuance-edit.sql, with a sheet for the damaged items. */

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
    select code as id, serial_number, item_name, quantity, unit, borrower as name_of_borrower,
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
    select to_char(at at time zone 'Asia/Manila', 'YYYY-MM-DD HH24:MI:SS') as time, kind as activity, actor as done_by, about, details
    from private.activity order by id desc) t;
  v_sheets := v_sheets || json_build_object('name', 'Activity log', 'rows', v_rows);
  for v_table in select tablename from pg_catalog.pg_tables where schemaname = 'public' and tablename not in ('profiles', 'categories', 'items', 'issues', 'damages') order by tablename loop
    execute format('select json_agg(t) from public.%I t', v_table) into v_rows;
    v_sheets := v_sheets || json_build_object('name', v_table, 'rows', coalesce(v_rows, '[]'::json));
  end loop;
  return array_to_json(v_sheets);
end $$;
