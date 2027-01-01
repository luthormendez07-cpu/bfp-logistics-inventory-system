-- BFP Logistics Database System: items are issued in person or online, and return dates can be extended.
-- Run once, after reminders.sql, in the Supabase SQL Editor.
-- Online: the item is issued for an approved request, so the requestor is its borrower, whatever was
-- typed. A request can be issued once. Deleting the issued item makes its request free again.
-- In person: there is no request, so the borrower, their email address and the return date are typed.
-- Both get the same reminder and thank-you emails. Items that were issued without a request before
-- this have no email address or return date. They get no emails until someone adds both.

create unique index one_issue_for_a_request on public.issues (request_id) where archived_at is null;

-- Adds the new kinds to whatever kinds are allowed now.
do $$
declare v_kinds text[];
begin
  -- The list is stored as 'a', 'b' or as '{a,b}', so both are read.
  select array_agg(distinct k order by k) into v_kinds from (
    select pg_catalog.regexp_split_to_table(m[1], '[{},]') as k from pg_catalog.pg_constraint, regexp_matches(pg_catalog.pg_get_constraintdef(oid), '''([a-z_{},]+)''', 'g') as m
      where conname = 'activity_kind_check' and conrelid = 'private.activity'::regclass) t
    where k <> '';
  if coalesce(cardinality(v_kinds), 0) < 10 then raise exception 'activity kinds not found'; end if;
  alter table private.activity drop constraint activity_kind_check;
  execute format('alter table private.activity add constraint activity_kind_check check (kind in (%s))',
    (select string_agg(quote_literal(k), ', ') from unnest(v_kinds || array['request_extended', 'issue_extended']) k));
end $$;

-- What only in-person items need. It is apart from issues, which Users can read, because it holds
-- email addresses. Only the functions below write it.
create table public.in_person (
  id          bigint primary key references public.issues (id),
  email       text not null check (char_length(email) <= 190 and email ~ '^[^\s@,;:<>()"\\]+@[^\s@,;:<>()"\\]+\.[^\s@,;:<>()"\\]+$'),
  return_date date not null
);
comment on column public.in_person.id is 'The issued item it belongs to.';
alter table public.in_person enable row level security;
revoke all on public.in_person from anon, authenticated;
grant select on public.in_person to authenticated;
create policy "Admins read in-person details" on public.in_person for select to authenticated
  using ((select access from public.profiles where id = (select auth.uid())) in ('admin', 'superadmin'));

-- The ID of what was issued for a request, or null.
create function private.issue_for(p_request_id bigint) returns text
language sql stable set search_path = '' as $$
  select code from public.issues where request_id = p_request_id and archived_at is null;
$$;
revoke all on function private.issue_for(bigint) from public;

-- Gives the borrower more time, until everything is returned. The reminders follow the new date.
create function public.extend_return_date(p_id bigint, p_return_date date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_personnel text := private.require_editor();
  v_request public.requests := private.hold_request(p_id, false);
begin
  if v_request.status <> 'approved' then return jsonb_build_object('status', 'not_approved'); end if;
  if exists (select from public.issues where request_id = p_id and archived_at is null and returned >= quantity) then
    return jsonb_build_object('status', 'returned');
  end if;
  if p_return_date is null or p_return_date <= v_request.return_date or not private.good_date(p_return_date) then
    return jsonb_build_object('status', 'bad_date');
  end if;
  update public.requests set return_date = p_return_date where id = p_id;
  perform private.log_request('request_extended', v_request, 'Return date: ' || to_char(v_request.return_date, 'FMDD Mon YYYY') || ' to ' || to_char(p_return_date, 'FMDD Mon YYYY') || '. Requestor: ' || v_request.requestor);
  return jsonb_build_object('status', 'ok', 'id', p_id, 'code', v_request.code, 'return_date', p_return_date);
end $$;
-- The same for an item issued in person. p_id is the issued item.
create function public.extend_issue(p_id bigint, p_return_date date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_personnel text := private.require_editor();
  v_issue public.issues := private.hold_issue(p_id, false);
  v_old date;
begin
  select return_date into v_old from public.in_person where id = p_id and v_issue.request_id is null;
  if v_old is null then raise exception 'not_found' using errcode = 'PT404'; end if;
  if v_issue.returned >= v_issue.quantity then return jsonb_build_object('status', 'returned'); end if;
  if p_return_date is null or p_return_date <= v_old or not private.good_date(p_return_date) then
    return jsonb_build_object('status', 'bad_date');
  end if;
  update public.in_person set return_date = p_return_date where id = p_id;
  perform private.log_issue('issue_extended', v_issue, 'Return date: ' || to_char(v_old, 'FMDD Mon YYYY') || ' to ' || to_char(p_return_date, 'FMDD Mon YYYY') || '. Borrower: ' || v_issue.borrower);
  return jsonb_build_object('status', 'ok', 'id', p_id, 'code', v_issue.code, 'return_date', p_return_date);
end $$;
revoke all on function public.extend_return_date(bigint, date), public.extend_issue(bigint, date) from public, anon;
grant execute on function public.extend_return_date(bigint, date), public.extend_issue(bigint, date) to authenticated;

/* Issuance: the same as in reminders.sql and issuance-edit.sql, with the rules above. */

drop function public.issue_item(uuid, bigint, integer, text, bigint), public.edit_issue(bigint, bigint, integer, text, bigint);

-- With a request, p_borrower, p_email and p_return_date don't count. Without one all three are needed.
create function public.issue_item(p_request uuid, p_id bigint, p_quantity integer, p_borrower text, p_request_id bigint default null,
  p_email text default null, p_return_date date default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_personnel text := private.require_editor();
  v_item public.items;
  v_issue public.issues;
  v_borrower text;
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
    select requestor into v_borrower from public.requests where id = p_request_id;
    insert into public.issues (request, request_id, item_id, serial_number, item_name, unit, quantity, borrower, issued_by)
    values (p_request, p_request_id, v_item.id, v_item.serial_number, v_item.name, v_item.unit, p_quantity, coalesce(v_borrower, private.tidy(p_borrower)), v_personnel)
    returning * into v_issue;
    if p_request_id is null then insert into public.in_person (id, email, return_date) values (v_issue.id, trim(p_email), p_return_date); end if;
    update public.items set stock = stock - p_quantity where id = p_id returning * into v_item;
    perform private.log_item('item_issued', v_item, v_issue.code || ': ' || v_issue.quantity || ' ' || v_item.unit || ' to ' || v_issue.borrower || coalesce(' for ' || (select code from public.requests where id = p_request_id), '') || '. Current stock: ' || v_item.stock);
  end if;
  return jsonb_build_object('status', 'ok', 'stock', v_item.stock, 'id', v_issue.id, 'code', v_issue.code,
    'serial_number', v_issue.serial_number, 'item_name', v_issue.item_name, 'quantity', v_issue.quantity, 'unit', v_issue.unit,
    'borrower', v_issue.borrower, 'request_id', v_issue.request_id, 'borrowed_at', v_issue.borrowed_at, 'issued_by', v_issue.issued_by, 'issued_at', v_issue.issued_at);
end $$;

-- p_request_id: 0 keeps the request it has, null makes it in person. Then the email address and the
-- return date are needed too, but an early item without them can stay without them.
create function public.edit_issue(p_id bigint, p_item_id bigint, p_quantity integer, p_borrower text, p_request_id bigint default 0,
  p_email text default null, p_return_date date default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_old public.issues;
  v_new public.issues;
  v_item public.items;
  v_changes text;
  v_request_id bigint;
  v_had public.in_person;
  v_has public.in_person;
begin
  perform private.require_editor();
  v_old := private.hold_issue(p_id, false, p_item_id);
  v_request_id := case when p_request_id = 0 then v_old.request_id else p_request_id end;
  -- The request it already has may be deleted meanwhile. Another one must be approved.
  if v_request_id is not null and v_request_id is distinct from v_old.request_id then
    if not private.can_issue_for(v_request_id) then return jsonb_build_object('status', 'request_gone'); end if;
    if private.issue_for(v_request_id) is not null then return jsonb_build_object('status', 'request_used'); end if;
  end if;
  select * into v_had from public.in_person where id = p_id;
  if v_request_id is null then
    v_has.email := coalesce(trim(p_email), v_had.email);
    v_has.return_date := coalesce(p_return_date, v_had.return_date);
    if (v_has.email is null) <> (v_has.return_date is null) or (v_has.email is null and v_old.request_id is not null) then raise exception 'details_needed'; end if;
    if v_has.email is not null and not private.good_date(v_has.return_date, v_had.return_date) then return jsonb_build_object('status', 'bad_date'); end if;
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
  update public.issues set item_id = v_item.id, serial_number = v_item.serial_number, item_name = v_item.name, unit = v_item.unit,
    quantity = p_quantity, borrower = coalesce((select requestor from public.requests where id = v_request_id), private.tidy(p_borrower)), request_id = v_request_id
  where id = p_id returning * into v_new;
  if v_has.email is null then delete from public.in_person where id = p_id;
  else
    insert into public.in_person (id, email, return_date) values (p_id, v_has.email, v_has.return_date)
      on conflict (id) do update set email = excluded.email, return_date = excluded.return_date;
  end if;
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
    case when v_new.request_id is null and v_had.return_date is distinct from v_has.return_date then 'Return date: ' || coalesce(to_char(v_had.return_date, 'FMDD Mon YYYY'), 'none') || ' to ' || to_char(v_has.return_date, 'FMDD Mon YYYY') end,
    case when v_new.request_id is null and v_had.email is distinct from v_has.email then 'Email address ' || case when v_had.email is null then 'added' else 'changed' end end);
  if v_changes <> '' then perform private.log_issue('issue_edited', v_new, v_changes || '. Current stock: ' || v_item.stock); end if;
  return jsonb_build_object('status', 'ok', 'id', v_new.id, 'code', v_new.code, 'stock', v_item.stock);
end $$;

revoke all on function public.issue_item(uuid, bigint, integer, text, bigint, text, date), public.edit_issue(bigint, bigint, integer, text, bigint, text, date) from public, anon;
grant execute on function public.issue_item(uuid, bigint, integer, text, bigint, text, date), public.edit_issue(bigint, bigint, integer, text, bigint, text, date) to authenticated;

create or replace function public.restore_issue(p_id bigint) returns jsonb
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
  if v_issue.request_id is not null and private.issue_for(v_issue.request_id) is not null then -- Its request was issued again meanwhile.
    return jsonb_build_object('status', 'request_used', 'code', private.issue_for(v_issue.request_id));
  end if;
  update public.issues set archived_at = null, archived_by = null where id = p_id;
  update public.items set stock = stock - v_issue.quantity where id = v_issue.item_id returning stock into v_stock;
  perform private.log_issue('issue_restored', v_issue, v_issue.quantity || ' ' || v_issue.unit || ' taken off the stock. Current stock: ' || v_stock);
  return jsonb_build_object('status', 'ok', 'stock', v_stock);
end $$;

/* Emails: the same as in reminders.sql, but for each issued item, whether it was in person or online. */

-- Every issued item that has someone to email. Online it is the requestor, unless the request was deleted.
create view private.borrowed as
  select i.id, i.request_id, i.quantity, i.returned, i.unit, i.item_name, i.serial_number, coalesce(q.code, i.code) as code,
    coalesce(q.first_name, i.borrower) as first_name, coalesce(q.requestor, i.borrower) as requestor,
    coalesce(q.email, p.email) as email, coalesce(q.return_date, p.return_date) as return_date
  from public.issues i
  left join public.requests q on q.id = i.request_id and q.status = 'approved' and q.archived_at is null
  left join public.in_person p on p.id = i.id and i.request_id is null
  where i.archived_at is null and (q.id is not null or p.id is not null);
revoke all on private.borrowed from public, anon, authenticated;

-- An email is about a request or about an item issued in person.
alter table private.emails alter column request_id drop not null;
alter table private.emails add column issue_id bigint references public.issues (id);
alter table private.emails add constraint about_one check (num_nonnulls(request_id, issue_id) = 1);
create unique index one_reminder_a_day_in_person on private.emails (issue_id, day) where kind = 'reminder';
comment on table private.emails is 'Every email that was started. A reminder is started once a day for each request, or item issued in person, at most.';

-- Whether a thank-you email is due for an issued item: all of it is back, some of it within the last
-- 3 days, and it was not thanked for before.
drop function private.thanks_due(bigint);
create function private.thanks_due(p_issue_id bigint) returns boolean
language sql stable set search_path = '' as $$
  select exists (select from private.borrowed b where b.id = p_issue_id and b.returned >= b.quantity)
    and exists (select from public.returns r where r.issue_id = p_issue_id and r.archived_at is null and r.returned_at > now() - interval '3 days')
    and not exists (select from private.emails e where e.kind = 'thanks' and p_issue_id = any (e.issue_ids)
      and (e.state <> 'failed' or e.attempts >= 5 or e.tried_at > now() - interval '5 minutes'));
$$;
revoke all on function private.thanks_due(bigint) from public;

create or replace function private.thank_when_returned() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if private.thanks_due(new.id) then perform private.start_emails(false); end if;
  return null;
exception when others then
  raise warning 'The thank-you email was not started: %', sqlerrm;
  return null;
end $$;
drop trigger thank_when_returned on public.issues;
create constraint trigger thank_when_returned after update of returned, quantity, request_id, archived_at on public.issues
  deferrable initially deferred for each row execute function private.thank_when_returned();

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
      request_id = v_one.request_id, issue_id = case when v_one.request_id is null then v_one.id end
    where id = (select max(id) from private.emails e where e.kind = v_kind and e.state = 'failed' and (v_kind = 'thanks' or e.day = private.today())
      and (e.request_id = v_one.request_id or v_one.id = any (e.issue_ids))) returning * into v_email;
  if v_email.id is null then
    insert into private.emails (kind, request_id, issue_id, issue_ids, run_id)
    values (v_kind, v_one.request_id, case when v_one.request_id is null then v_one.id end, array[v_one.id], v_run.id) returning * into v_email;
  end if;
  return jsonb_build_object('status', 'ok', 'id', v_email.id, 'kind', v_kind, 'code', v_one.code, 'in_person', v_one.request_id is null, 'first_name', v_one.first_name,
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
    select case when p_state <> 'sent' then 'email_failed' when v_email.kind = 'thanks' then 'thanks_sent' else 'reminder_sent' end, 'The system', coalesce(q.requestor, i.borrower) || ' (' || coalesce(q.code, i.code) || ')',
      case when p_state = 'sent' then '' when v_email.kind = 'thanks' then 'Thank-you email. ' else 'Reminder email. ' end
        || case when v_email.kind = 'thanks' then 'Everything was returned: ' else 'Still borrowed: ' end
        || (select string_agg((case when v_email.kind = 'thanks' then quantity else quantity - returned end) || ' ' || unit || ' of ' || item_name, ', ' order by id) from public.issues where id = any (v_email.issue_ids))
        || case when v_email.kind = 'reminder' then '. Return date: ' || to_char(coalesce(q.return_date, p.return_date), 'FMDD Mon YYYY') else '' end
    from (select) one left join public.requests q on q.id = v_email.request_id left join public.issues i on i.id = v_email.issue_id left join public.in_person p on p.id = i.id;
  end if;
  return jsonb_build_object('status', 'ok');
end $$;

/* Returned: the same as in reminders.sql, also for items issued in person. */

create or replace function public.store_return(p_request uuid, p_issue_id bigint, p_quantity integer, p_returner text) returns jsonb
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
  select * into v_issue from public.issues where id = v_return.issue_id;
  return jsonb_build_object('status', 'ok', 'thanks', (select requestor from private.borrowed where id = v_issue.id and private.thanks_due(id)), 'stock', v_stock, 'id', v_return.id, 'code', v_return.code,
    'serial_number', v_return.serial_number, 'item_name', v_return.item_name, 'quantity', v_return.quantity, 'unit', v_return.unit,
    'borrower', v_return.borrower, 'received_by', v_return.received_by, 'returned_by', v_return.returned_by, 'returned_at', v_return.returned_at);
end $$;

/* Backup: the same as in reminders.sql, with the email address and return date of each issued item. */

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
      case when request_id is null then 'In person' else 'Online' end as asked, (select q.code from public.requests q where q.id = s.request_id) as request_id,
      coalesce((select q.email from public.requests q where q.id = s.request_id), (select p.email from public.in_person p where p.id = s.id)) as email_address,
      to_char(coalesce((select q.return_date from public.requests q where q.id = s.request_id), (select p.return_date from public.in_person p where p.id = s.id)), 'YYYY-MM-DD') as return_date,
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
  for v_table in select tablename from pg_catalog.pg_tables where schemaname = 'public' and tablename not in ('profiles', 'categories', 'items', 'issues', 'damages', 'returns', 'requests', 'in_person') order by tablename loop
    execute format('select json_agg(t) from public.%I t', v_table) into v_rows;
    v_sheets := v_sheets || json_build_object('name', v_table, 'rows', coalesce(v_rows, '[]'::json));
  end loop;
  return array_to_json(v_sheets);
end $$;
