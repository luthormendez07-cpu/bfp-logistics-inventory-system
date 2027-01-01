-- BFP Logistics Database System: the Issuance page.
-- Run once, after archive.sql, in the Supabase SQL Editor.
-- The Super admin and Admins issue items. Users only read the list. Issuing an item
-- and taking it off the current stock happen together, or not at all.

-- The ID people see, such as ISS-00001. It is never used twice.
alter table public.issues add column code text not null unique generated always as (
  'ISS-' || lpad(id::text, greatest(5, char_length(id::text)), '0')) stored;
alter table public.issues rename column received_by to borrower;
alter table public.issues rename constraint issues_received_by_check to issues_borrower_check;
alter table public.issues add column borrowed_at timestamptz not null default now();
comment on column public.issues.issued_by is 'Who issued it. The name is copied, so it stays if the account is deleted.';

-- Each record carries the item's serial number, name and unit, so Users can still read
-- them after the item is archived. Correcting the item in Inventory corrects them here too.
alter table public.items add constraint items_for_issues unique (id, serial_number, name, unit);
alter table public.issues add column serial_number text, add column item_name text, add column unit text;
update public.issues s set serial_number = i.serial_number, item_name = i.name, unit = i.unit from public.items i where i.id = s.item_id;
alter table public.issues
  alter column serial_number set not null, alter column item_name set not null, alter column unit set not null,
  drop constraint issues_item_id_fkey,
  add constraint issues_item foreign key (item_id, serial_number, item_name, unit)
    references public.items (id, serial_number, name, unit) on update cascade;

-- Issues some of an item. The item is held until this is done, so when two people
-- issue it at once, the second one sees what the first one left.
drop function public.issue_item(uuid, bigint, integer, text);
create function public.issue_item(p_request uuid, p_id bigint, p_quantity integer, p_borrower text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_personnel text := private.require_editor();
  v_item public.items;
  v_issue public.issues;
begin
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
    insert into public.issues (request, item_id, serial_number, item_name, unit, quantity, borrower, issued_by)
    values (p_request, v_item.id, v_item.serial_number, v_item.name, v_item.unit, p_quantity, private.tidy(p_borrower), v_personnel)
    returning * into v_issue;
    update public.items set stock = stock - p_quantity where id = p_id returning * into v_item;
    perform private.log_item('item_issued', v_item, v_issue.code || ': ' || v_issue.quantity || ' ' || v_item.unit || ' to ' || v_issue.borrower || '. Current stock: ' || v_item.stock);
  end if;
  return jsonb_build_object('status', 'ok', 'stock', v_item.stock, 'id', v_issue.id, 'code', v_issue.code,
    'serial_number', v_issue.serial_number, 'item_name', v_issue.item_name, 'quantity', v_issue.quantity, 'unit', v_issue.unit,
    'borrower', v_issue.borrower, 'borrowed_at', v_issue.borrowed_at, 'issued_by', v_issue.issued_by, 'issued_at', v_issue.issued_at);
end $$;
revoke all on function public.issue_item(uuid, bigint, integer, text) from public, anon;
grant execute on function public.issue_item(uuid, bigint, integer, text) to authenticated;

/* Backup: the same as in archive.sql, with the whole issuance record. */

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
      to_char(issued_at at time zone 'Asia/Manila', 'YYYY-MM-DD HH24:MI:SS') as issued_date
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
