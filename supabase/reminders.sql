-- BFP Logistics Database System: reminder and thank-you emails for borrowed items.
-- Run once, after names-and-copies.sql, in the Supabase SQL Editor.
-- An issued item can belong to an approved request, which holds the email address and the return
-- date. From the return date on, the requestor gets one reminder each morning at 8:00, until all of
-- it is returned. Then they get one thank-you email. Items issued without a request get no emails.
-- The database decides who gets an email. The requests function on Supabase's server sends it.

create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;

alter table public.issues add column request_id bigint references public.requests (id);
create index issues_request_id on public.issues (request_id);
comment on column public.issues.request_id is 'The approved request it was issued for, or empty. Its reminders and thank-you email go to that requestor.';
comment on column public.issues.request is 'Made by the page for each form, so sending the same form twice stores it once. It has nothing to do with request_id.';

-- Adds the new kinds to whatever kinds are allowed now.
do $$
declare v_kinds text[];
begin
  select array_agg(distinct k) into v_kinds from (
    select m[1] as k from pg_catalog.pg_constraint, regexp_matches(pg_catalog.pg_get_constraintdef(oid), '''([a-z_]+)''', 'g') as m
      where conname = 'activity_kind_check' and conrelid = 'private.activity'::regclass
    union all select unnest(array['reminder_sent', 'thanks_sent', 'email_failed'])) t;
  alter table private.activity drop constraint activity_kind_check;
  execute format('alter table private.activity add constraint activity_kind_check check (kind = any (%L::text[]))', v_kinds);
end $$;

-- Every email that was started. A reminder is started once a day for each request at most.
create table private.emails (
  id         bigint generated always as identity primary key,
  kind       text not null check (kind in ('reminder', 'thanks')),
  request_id bigint not null references public.requests (id),
  issue_ids  bigint[] not null,
  day        date not null default private.today(),
  state      text not null default 'sending' check (state in ('sending', 'sent', 'failed', 'unsure')),
  attempts   integer not null default 1,
  run_id     bigint not null,
  tried_at   timestamptz not null default now()
);
create unique index one_reminder_a_day on private.emails (request_id, day) where kind = 'reminder';
create index emails_request_id on private.emails (request_id);
comment on column private.emails.state is 'failed: it surely did not go out, so it is tried again. sending or unsure: it may have gone out, so it is not.';

-- Each time emails are sent there is a new key, good for 10 minutes. Only its hash is kept. The
-- requests function must show the key, so nobody else can start emails or read what is in them.
create table private.email_runs (
  id        bigint generated always as identity primary key,
  key_hash  text not null unique,
  reminders boolean not null,
  at        timestamptz not null default now()
);
alter table private.emails enable row level security;
alter table private.email_runs enable row level security;
revoke all on private.emails, private.email_runs from public, anon, authenticated;

create function private.can_issue_for(p_request_id bigint) returns boolean
language sql stable set search_path = '' as $$
  select exists (select from public.requests where id = p_request_id and status = 'approved' and archived_at is null);
$$;

-- The issued items a thank-you email is due for, or null. Everything issued for the request must be
-- back, some of it within the last 3 days, and an item that was thanked for is not thanked for again.
create function private.thanks_due(p_request_id bigint) returns bigint[]
language sql stable set search_path = '' as $$
  select array_agg(i.id order by i.id) from public.issues i
  where i.request_id = p_request_id and i.archived_at is null and private.can_issue_for(p_request_id)
    and not exists (select from public.issues o where o.request_id = p_request_id and o.archived_at is null and o.returned < o.quantity)
    and exists (select from public.returns r where r.issue_id = i.id and r.archived_at is null and r.returned_at > now() - interval '3 days')
    and not exists (select from private.emails e where e.kind = 'thanks' and e.request_id = p_request_id and i.id = any (e.issue_ids)
      and (e.state <> 'failed' or e.attempts >= 5 or e.tried_at > now() - interval '5 minutes'));
$$;

-- Asks the requests function to send what is due.
create function private.start_emails(p_reminders boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare v_key text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  delete from private.email_runs where at < now() - interval '1 day';
  insert into private.email_runs (key_hash, reminders) values (encode(sha256(convert_to(v_key, 'UTF8')), 'hex'), p_reminders);
  perform net.http_post(url := 'https://YOUR-PROJECT.supabase.co/functions/v1/requests',
    body := jsonb_build_object('key', v_key), timeout_milliseconds := 20000);
end $$;

-- Sends the thank-you email once a change leaves everything returned. It looks when the whole change
-- is saved. A problem with emails never stops the change itself, and the next morning tries again.
create function private.thank_when_returned() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if private.thanks_due(new.request_id) is not null then perform private.start_emails(false); end if;
  return null;
exception when others then
  raise warning 'The thank-you email was not started: %', sqlerrm;
  return null;
end $$;
create constraint trigger thank_when_returned after update of returned, quantity, request_id, archived_at on public.issues
  deferrable initially deferred for each row when (new.request_id is not null) execute function private.thank_when_returned();

create function private.run_of(p_key text) returns private.email_runs
language plpgsql stable set search_path = '' as $$
declare v_run private.email_runs;
begin
  select * into v_run from private.email_runs where key_hash = encode(sha256(convert_to(p_key, 'UTF8')), 'hex') and at > now() - interval '10 minutes';
  if v_run.id is null then raise exception 'not_allowed' using errcode = '42501'; end if;
  return v_run;
end $$;

-- Gives the next email to send and marks it as started, so nobody gets it twice.
create function public.claim_email(p_key text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_run private.email_runs := private.run_of(p_key);
  v_request public.requests;
  v_issues bigint[];
  v_email private.emails;
begin
  perform pg_advisory_xact_lock(hashtextextended('items', 0)); -- What is borrowed can't change meanwhile.
  select q.* into v_request from public.requests q
  where q.id in (select i.request_id from public.returns r join public.issues i on i.id = r.issue_id where r.returned_at > now() - interval '3 days')
    and private.thanks_due(q.id) is not null order by q.id limit 1;
  if v_request.id is not null then
    v_issues := private.thanks_due(v_request.id);
    update private.emails set state = 'sending', attempts = attempts + 1, run_id = v_run.id, tried_at = now(), issue_ids = v_issues
      where id = (select max(id) from private.emails where kind = 'thanks' and request_id = v_request.id and state = 'failed') returning * into v_email;
    if v_email.id is null then
      insert into private.emails (kind, request_id, issue_ids, run_id) values ('thanks', v_request.id, v_issues, v_run.id) returning * into v_email;
    end if;
  elsif v_run.reminders then
    select q.* into v_request from public.requests q
    where q.status = 'approved' and q.archived_at is null and q.return_date <= private.today()
      and exists (select from public.issues i where i.request_id = q.id and i.archived_at is null and i.returned < i.quantity)
      and not exists (select from private.emails e where e.kind = 'reminder' and e.request_id = q.id and e.day = private.today()
        and (e.state <> 'failed' or e.tried_at > now() - interval '5 minutes'))
    order by q.id limit 1;
    if v_request.id is not null then
      select array_agg(id order by id) into v_issues from public.issues where request_id = v_request.id and archived_at is null and returned < quantity;
      insert into private.emails as e (kind, request_id, issue_ids, run_id) values ('reminder', v_request.id, v_issues, v_run.id)
      on conflict (request_id, day) where kind = 'reminder'
        do update set state = 'sending', attempts = e.attempts + 1, run_id = v_run.id, tried_at = now(), issue_ids = v_issues
      returning * into v_email;
    end if;
  end if;
  if v_email.id is null then return jsonb_build_object('status', 'none'); end if;
  return jsonb_build_object('status', 'ok', 'id', v_email.id, 'kind', v_email.kind, 'code', v_request.code, 'first_name', v_request.first_name,
    'requestor', v_request.requestor, 'email', v_request.email, 'return_date', v_request.return_date, 'days_late', private.today() - v_request.return_date,
    'items', (select jsonb_agg(jsonb_build_object('item_name', item_name, 'serial_number', serial_number, 'unit', unit,
      'quantity', case when v_email.kind = 'thanks' then quantity else quantity - returned end) order by id) from public.issues where id = any (v_issues)));
end $$;

-- Notes how it went, also in the activity log. An email that keeps failing is noted once.
create function public.finish_email(p_key text, p_id bigint, p_state text) returns jsonb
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

revoke all on function private.can_issue_for(bigint), private.thanks_due(bigint), private.start_emails(boolean), private.thank_when_returned(), private.run_of(text) from public;
-- The requests function calls these without anyone signed in. Without a key of the last 10 minutes they refuse.
revoke all on function public.claim_email(text), public.finish_email(text, bigint, text) from public, authenticated;
grant execute on function public.claim_email(text), public.finish_email(text, bigint, text) to anon;

-- 0:00 in UTC is 8:00 AM in the Philippines. The later runs send only what failed or did not fit in the first.
select cron.schedule('return-reminders', '0,10,20,30,40,50 0 * * *', 'select private.start_emails(true)');

/* Issuance: the same as in issuance.sql and returns.sql, with the request it is issued for. */

drop function public.issue_item(uuid, bigint, integer, text), public.edit_issue(bigint, bigint, integer, text);

create function public.issue_item(p_request uuid, p_id bigint, p_quantity integer, p_borrower text, p_request_id bigint default null) returns jsonb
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
    -- Only an approved request can be chosen. Someone may have deleted it meanwhile.
    if p_request_id is not null and not private.can_issue_for(p_request_id) then return jsonb_build_object('status', 'request_gone'); end if;
    insert into public.issues (request, request_id, item_id, serial_number, item_name, unit, quantity, borrower, issued_by)
    values (p_request, p_request_id, v_item.id, v_item.serial_number, v_item.name, v_item.unit, p_quantity, private.tidy(p_borrower), v_personnel)
    returning * into v_issue;
    update public.items set stock = stock - p_quantity where id = p_id returning * into v_item;
    perform private.log_item('item_issued', v_item, v_issue.code || ': ' || v_issue.quantity || ' ' || v_item.unit || ' to ' || v_issue.borrower || coalesce(' for ' || (select code from public.requests where id = p_request_id), '') || '. Current stock: ' || v_item.stock);
  end if;
  return jsonb_build_object('status', 'ok', 'stock', v_item.stock, 'id', v_issue.id, 'code', v_issue.code,
    'serial_number', v_issue.serial_number, 'item_name', v_issue.item_name, 'quantity', v_issue.quantity, 'unit', v_issue.unit,
    'borrower', v_issue.borrower, 'request_id', v_issue.request_id, 'borrowed_at', v_issue.borrowed_at, 'issued_by', v_issue.issued_by, 'issued_at', v_issue.issued_at);
end $$;

-- p_request_id: 0 keeps the request it has, null takes it off.
create function public.edit_issue(p_id bigint, p_item_id bigint, p_quantity integer, p_borrower text, p_request_id bigint default 0) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_old public.issues;
  v_new public.issues;
  v_item public.items;
  v_changes text;
  v_request_id bigint;
begin
  perform private.require_editor();
  v_old := private.hold_issue(p_id, false, p_item_id);
  v_request_id := case when p_request_id = 0 then v_old.request_id else p_request_id end;
  -- The request it already has may be deleted meanwhile. Another one must be approved.
  if v_request_id is distinct from v_old.request_id and v_request_id is not null and not private.can_issue_for(v_request_id) then
    return jsonb_build_object('status', 'request_gone');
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
    quantity = p_quantity, borrower = private.tidy(p_borrower), request_id = v_request_id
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
    case when v_old.borrower <> v_new.borrower then 'Borrower: ' || v_old.borrower || ' to ' || v_new.borrower end,
    case when v_old.request_id is distinct from v_new.request_id then 'Request: ' || coalesce((select code from public.requests where id = v_old.request_id), 'none')
      || ' to ' || coalesce((select code from public.requests where id = v_new.request_id), 'none') end);
  if v_changes <> '' then perform private.log_issue('issue_edited', v_new, v_changes || '. Current stock: ' || v_item.stock); end if;
  return jsonb_build_object('status', 'ok', 'id', v_new.id, 'code', v_new.code, 'stock', v_item.stock);
end $$;

revoke all on function public.issue_item(uuid, bigint, integer, text, bigint), public.edit_issue(bigint, bigint, integer, text, bigint) from public, anon;
grant execute on function public.issue_item(uuid, bigint, integer, text, bigint), public.edit_issue(bigint, bigint, integer, text, bigint) to authenticated;

/* Returned: the same as in requests-only.sql. It also says who gets a thank-you email, if anyone. */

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
  return jsonb_build_object('status', 'ok', 'thanks', (select requestor from public.requests where id = v_issue.request_id and private.thanks_due(id) is not null), 'stock', v_stock, 'id', v_return.id, 'code', v_return.code,
    'serial_number', v_return.serial_number, 'item_name', v_return.item_name, 'quantity', v_return.quantity, 'unit', v_return.unit,
    'borrower', v_return.borrower, 'received_by', v_return.received_by, 'returned_by', v_return.returned_by, 'returned_at', v_return.returned_at);
end $$;

/* Backup: the same as in requests-only.sql, with the request of each issued item. */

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
