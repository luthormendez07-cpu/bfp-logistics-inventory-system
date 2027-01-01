-- BFP Logistics Database System: editing and deleting issued items.
-- Run once, after issuance.sql, in the Supabase SQL Editor.
-- The current stock always follows: editing a quantity changes it, deleting a record gives
-- back what was issued, and restoring the record takes it off again. Deleting only moves a
-- record to the archive. The Super admin and Admins edit and delete. Only the Super admin restores.

alter table public.issues add column archived_at timestamptz;
alter table public.issues add column archived_by text;
alter table public.issues add constraint issue_archived_by_someone check ((archived_at is null) = (archived_by is null));
comment on column public.issues.archived_at is 'When it was deleted on the website. Its quantity is back in the stock. Empty: it is issued.';

-- Users do not see the archive.
drop policy "Approved people read issues" on public.issues;
create policy "Approved people read issues" on public.issues for select to authenticated
  using ((select access from public.profiles where id = (select auth.uid())) in ('admin', 'superadmin')
    or (archived_at is null and (select access from public.profiles where id = (select auth.uid())) = 'user'));

alter table private.activity drop constraint activity_kind_check;
alter table private.activity add constraint activity_kind_check check (kind in (
  'signed_in', 'locked', 'registered', 'password_changed', 'account_created', 'account_edited', 'account_deleted', 'backup',
  'account_approved', 'account_rejected', 'made_admin', 'made_user',
  'item_stored', 'item_edited', 'item_issued', 'item_archived', 'item_restored', 'issue_edited', 'issue_archived', 'issue_restored'));

create function private.log_issue(p_kind text, p_issue public.issues, p_details text) returns void
language sql security definer set search_path = '' as $$
  insert into private.activity (kind, actor_id, actor, about, details)
  values (p_kind, auth.uid(), coalesce(private.name_of(auth.uid()), 'Unknown'), p_issue.item_name || ' (' || p_issue.code || ')', p_details);
$$;

-- Finds a record and holds it and its item. The first lock is the one edit_item uses too, so
-- two changes never wait for each other.
create function private.hold_issue(p_id bigint, p_archived boolean, p_other_item bigint default null) returns public.issues
language plpgsql security definer set search_path = '' as $$
declare v_issue public.issues;
begin
  perform pg_advisory_xact_lock(hashtextextended('items', 0));
  select * into v_issue from public.issues where id = p_id and (archived_at is not null) = p_archived for update;
  if v_issue.id is null then raise exception 'not_found' using errcode = 'PT404'; end if;
  perform 1 from public.items where id in (v_issue.item_id, p_other_item) order by id for update;
  return v_issue;
end $$;

-- Corrects a record. When it was the wrong item, the first item gets its stock back.
create function public.edit_issue(p_id bigint, p_item_id bigint, p_quantity integer, p_borrower text) returns jsonb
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
  if v_item.id = v_old.item_id then v_item.stock := v_item.stock + v_old.quantity; end if;
  if p_quantity > v_item.stock then
    return jsonb_build_object('status', 'not_enough', 'stock', v_item.stock);
  end if;
  update public.issues set item_id = v_item.id, serial_number = v_item.serial_number, item_name = v_item.name, unit = v_item.unit,
    quantity = p_quantity, borrower = private.tidy(p_borrower)
  where id = p_id returning * into v_new;
  update public.items set stock = stock + v_old.quantity where id = v_old.item_id;
  update public.items set stock = stock - v_new.quantity where id = v_new.item_id returning * into v_item;
  v_changes := concat_ws('. ',
    case when v_old.item_id <> v_new.item_id then 'Item: ' || v_old.item_name || ', ' || v_old.serial_number || ' to ' || v_new.item_name || ', ' || v_new.serial_number end,
    case when v_old.quantity <> v_new.quantity then 'Quantity: ' || v_old.quantity || ' to ' || v_new.quantity end,
    case when v_old.borrower <> v_new.borrower then 'Borrower: ' || v_old.borrower || ' to ' || v_new.borrower end);
  if v_changes <> '' then perform private.log_issue('issue_edited', v_new, v_changes || '. Current stock: ' || v_item.stock); end if;
  return jsonb_build_object('status', 'ok', 'id', v_new.id, 'code', v_new.code, 'stock', v_item.stock);
end $$;

create function public.archive_issue(p_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_personnel text := private.require_editor();
  v_issue public.issues := private.hold_issue(p_id, false);
  v_stock integer;
begin
  update public.issues set archived_at = now(), archived_by = v_personnel where id = p_id;
  update public.items set stock = stock + v_issue.quantity where id = v_issue.item_id returning stock into v_stock;
  perform private.log_issue('issue_archived', v_issue, v_issue.quantity || ' ' || v_issue.unit || ' back in the stock. Current stock: ' || v_stock);
  return jsonb_build_object('status', 'ok', 'stock', v_stock);
end $$;

create function public.restore_issue(p_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := private.require_superadmin(); -- Admins can delete, but not restore.
  v_issue public.issues := private.hold_issue(p_id, true);
  v_stock integer;
begin
  select stock into v_stock from public.items where id = v_issue.item_id;
  if v_issue.quantity > v_stock then -- It was issued to someone else meanwhile.
    return jsonb_build_object('status', 'not_enough', 'stock', v_stock);
  end if;
  update public.issues set archived_at = null, archived_by = null where id = p_id;
  update public.items set stock = stock - v_issue.quantity where id = v_issue.item_id returning stock into v_stock;
  perform private.log_issue('issue_restored', v_issue, v_issue.quantity || ' ' || v_issue.unit || ' taken off the stock. Current stock: ' || v_stock);
  return jsonb_build_object('status', 'ok', 'stock', v_stock);
end $$;

revoke all on function private.log_issue(text, public.issues, text), private.hold_issue(bigint, boolean, bigint) from public;
revoke all on function public.edit_issue(bigint, bigint, integer, text), public.archive_issue(bigint), public.restore_issue(bigint) from public, anon;
grant execute on function public.edit_issue(bigint, bigint, integer, text), public.archive_issue(bigint), public.restore_issue(bigint) to authenticated;

/* Backup: the same as in issuance.sql, with deleted records marked as archived. */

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
    select to_char(at at time zone 'Asia/Manila', 'YYYY-MM-DD HH24:MI:SS') as time, kind as activity, actor as done_by, about, details
    from private.activity order by id desc) t;
  v_sheets := v_sheets || json_build_object('name', 'Activity log', 'rows', v_rows);
  for v_table in select tablename from pg_catalog.pg_tables where schemaname = 'public' and tablename not in ('profiles', 'categories', 'items', 'issues') order by tablename loop
    execute format('select json_agg(t) from public.%I t', v_table) into v_rows;
    v_sheets := v_sheets || json_build_object('name', v_table, 'rows', coalesce(v_rows, '[]'::json));
  end loop;
  return array_to_json(v_sheets);
end $$;
