-- BFP Logistics Database System: the Inventory page.
-- Run once, after approval-email.sql, in the Supabase SQL Editor.
-- The Super admin and Admins store, edit and issue items. Users only read them.
-- Nothing can be changed directly: every change goes through the functions below,
-- which check the person's access here in the database.

-- The only categories an item can have. Rename one here and every item follows, such as
-- update public.categories set name = 'NEW NAME' where name = 'OLD NAME';
create table public.categories (
  name  text primary key check (char_length(name) between 1 and 60),
  place integer not null unique
);
comment on column public.categories.place is 'The order in the list on the website.';
insert into public.categories (place, name) values
  (1, 'PPE'),
  (2, 'FIRE TRUCKS'),
  (3, 'RESCUE TOOLS AND EQUIPMENT'),
  (4, 'OFFICE EQUIPMENT'),
  (5, 'STATION EQUIPMENT'),
  (6, 'UTILITY VEHICLES'),
  (7, 'MISCELLANEOUS (BOOKS, ETC.)'),
  (8, 'MEDICAL EQUIPMENT'),
  (9, 'ARSON AND INVESTIGATION EQUIPMENT'),
  (10, 'SCBA'),
  (11, 'FIRE FIGHTING EQUIPMENT');

create table public.items (
  id            bigint generated always as identity primary key,
  serial_number text check (char_length(serial_number) between 1 and 60),
  name          text not null check (char_length(name) between 1 and 120),
  quantity      integer not null check (quantity between 1 and 1000000),
  unit          text not null check (char_length(unit) between 1 and 30),
  category      text not null references public.categories (name) on update cascade,
  stock         integer not null,
  personnel     text not null,
  stored_at     timestamptz not null default now(),
  request       uuid not null unique,
  constraint stock_in_range check (stock between 0 and quantity)
);
-- The same serial number cannot be stored twice, in capitals or not. Items without one are fine.
create unique index items_serial_number on public.items (lower(serial_number));
create index items_category on public.items (category);
comment on column public.items.quantity is 'How many were stored. Issuing does not change it.';
comment on column public.items.stock is 'How many are left: the quantity minus everything issued. Only the functions change it.';
comment on column public.items.personnel is 'Who stored it. The name is copied, so it stays if the account is deleted.';
comment on column public.items.request is 'Made by the page for each form, so sending the same form twice stores it once.';

create table public.issues (
  id          bigint generated always as identity primary key,
  item_id     bigint not null references public.items (id),
  quantity    integer not null check (quantity > 0),
  received_by text not null check (char_length(received_by) between 1 and 120),
  issued_by   text not null,
  issued_at   timestamptz not null default now(),
  request     uuid not null unique
);
create index issues_item_id on public.issues (item_id);

-- Only approved people can read. Someone who is still waiting sees nothing.
alter table public.categories enable row level security;
alter table public.items enable row level security;
alter table public.issues enable row level security;
revoke all on public.categories, public.items, public.issues from anon, authenticated;
grant select on public.categories, public.items, public.issues to authenticated;
create policy "Approved people read categories" on public.categories for select to authenticated
  using ((select access from public.profiles where id = (select auth.uid())) in ('user', 'admin', 'superadmin'));
create policy "Approved people read items" on public.items for select to authenticated
  using ((select access from public.profiles where id = (select auth.uid())) in ('user', 'admin', 'superadmin'));
create policy "Approved people read issues" on public.issues for select to authenticated
  using ((select access from public.profiles where id = (select auth.uid())) in ('user', 'admin', 'superadmin'));

-- Stops anyone who is not an Admin or Super admin at this moment. Gives their name.
create function private.require_editor() returns text
language plpgsql stable security definer set search_path = '' as $$
declare v_name text;
begin
  select first_name || ' ' || surname into v_name
  from public.profiles where id = (select auth.uid()) and access in ('admin', 'superadmin');
  if v_name is null then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  return v_name;
end $$;

-- Removes spaces that were typed by mistake. Gives null when nothing is left.
create function private.tidy(p_text text) returns text
language sql immutable set search_path = '' as $$
  select nullif(trim(regexp_replace(p_text, '\s+', ' ', 'g')), '');
$$;

/* Activity log */

alter table private.activity drop constraint activity_kind_check;
alter table private.activity add constraint activity_kind_check check (kind in (
  'signed_in', 'locked', 'registered', 'password_changed', 'account_created', 'account_edited', 'account_deleted', 'backup',
  'account_approved', 'account_rejected', 'made_admin', 'made_user', 'item_stored', 'item_edited', 'item_issued'));

create function private.log_item(p_kind text, p_item public.items, p_details text) returns void
language sql security definer set search_path = '' as $$
  insert into private.activity (kind, actor_id, actor, about, details)
  values (p_kind, auth.uid(), coalesce(private.name_of(auth.uid()), 'Unknown'), p_item.name || ' (ID ' || p_item.id || ')', p_details);
$$;

/* Store, edit and issue */

create function public.store_item(p_request uuid, p_serial text, p_name text, p_quantity integer, p_unit text, p_category text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_personnel text := private.require_editor();
  v_serial text := private.tidy(p_serial);
  v_item public.items;
begin
  -- One at a time, so two people cannot store the same serial number.
  perform pg_advisory_xact_lock(hashtextextended('items', 0));
  select * into v_item from public.items where request = p_request;
  if v_item.id is not null then return jsonb_build_object('status', 'ok', 'id', v_item.id); end if;
  select * into v_item from public.items where lower(serial_number) = lower(v_serial);
  if v_item.id is not null then
    return jsonb_build_object('status', 'serial_used', 'id', v_item.id, 'name', v_item.name);
  end if;
  insert into public.items (request, serial_number, name, quantity, unit, category, stock, personnel)
  values (p_request, v_serial, private.tidy(p_name), p_quantity, private.tidy(p_unit), p_category, p_quantity, v_personnel)
  returning * into v_item;
  perform private.log_item('item_stored', v_item, concat_ws('. ', v_item.quantity || ' ' || v_item.unit, 'Category: ' || v_item.category, 'Serial number: ' || v_item.serial_number));
  return jsonb_build_object('status', 'ok', 'id', v_item.id);
end $$;

-- Corrects an item. What was already issued stays issued, so the stock follows the new quantity.
create function public.edit_item(p_id bigint, p_serial text, p_name text, p_quantity integer, p_unit text, p_category text) returns jsonb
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
  select * into v_old from public.items where id = p_id for update;
  if v_old.id is null then raise exception 'not_found' using errcode = 'PT404'; end if;
  select * into v_other from public.items where lower(serial_number) = lower(v_serial) and id <> p_id;
  if v_other.id is not null then
    return jsonb_build_object('status', 'serial_used', 'id', v_other.id, 'name', v_other.name);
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
    case when v_old.serial_number is distinct from v_new.serial_number then 'Serial number: ' || coalesce(v_old.serial_number, 'none') || ' to ' || coalesce(v_new.serial_number, 'none') end,
    case when v_old.quantity <> v_new.quantity then 'Quantity: ' || v_old.quantity || ' to ' || v_new.quantity || ', current stock: ' || v_old.stock || ' to ' || v_new.stock end,
    case when v_old.unit <> v_new.unit then 'Unit: ' || v_old.unit || ' to ' || v_new.unit end,
    case when v_old.category <> v_new.category then 'Category: ' || v_old.category || ' to ' || v_new.category end);
  if v_changes <> '' then perform private.log_item('item_edited', v_new, v_changes); end if;
  return jsonb_build_object('status', 'ok', 'id', p_id);
end $$;

-- Issues some of an item. The item is held until this is done, so when two people
-- issue it at once, the second one sees what the first one left.
create function public.issue_item(p_request uuid, p_id bigint, p_quantity integer, p_received_by text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_personnel text := private.require_editor();
  v_item public.items;
  v_issue public.issues;
begin
  select * into v_item from public.items where id = p_id for update;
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

/* Backup */

-- The same as in settings.sql, with a sheet for the inventory and one for what was issued.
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
    select id, serial_number, name as item_name, quantity, unit, category, personnel as inventory_personnel,
      to_char(stored_at at time zone 'Asia/Manila', 'YYYY-MM-DD HH24:MI:SS') as inventory_date, stock as current_stock
    from public.items order by id) t;
  v_sheets := v_sheets || json_build_object('name', 'Inventory', 'rows', coalesce(v_rows, '[]'::json));
  select json_agg(t) into v_rows from (
    select s.id, s.item_id, i.name as item_name, i.serial_number, s.quantity, i.unit, s.received_by, s.issued_by,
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

revoke all on function private.require_editor(), private.tidy(text), private.log_item(text, public.items, text) from public;
revoke all on function public.store_item(uuid, text, text, integer, text, text), public.edit_item(bigint, text, text, integer, text, text),
  public.issue_item(uuid, bigint, integer, text) from public, anon;
grant execute on function public.store_item(uuid, text, text, integer, text, text), public.edit_item(bigint, text, text, integer, text, text),
  public.issue_item(uuid, bigint, integer, text) to authenticated;
