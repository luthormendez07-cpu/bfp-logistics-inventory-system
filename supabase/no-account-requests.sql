-- BFP Logistics Database System: people without an account can request an item.
-- Run once, after in-person-requests.sql, in the Supabase SQL Editor.
-- Anyone can open request.html, so the rules are here and not on the page. A request is stored
-- only with the 6-digit code that was emailed to the person's own address. Only the requests function
-- on Supabase's server can call the two functions below, because it alone may see the code. The page
-- gets back nothing except the request that was just stored.

alter table public.requests add column no_account boolean not null default false,
  add constraint no_account_or_in_person check (not (no_account and in_person));
comment on column public.requests.no_account is 'Sent from request.html by someone without an account, whose email address was confirmed with a code.';

-- One row for each code that was emailed. Rows older than a day are removed when the next code is asked for.
create table private.visitor_codes (
  ticket    uuid primary key default gen_random_uuid(),
  email     text not null check (char_length(email) <= 190 and email ~ '^[^\s@,;:<>()"\\]+@[^\s@,;:<>()"\\]+\.[^\s@,;:<>()"\\]+$'),
  network   inet,
  code_hash text not null,
  tries     integer not null default 0,
  made_at   timestamptz not null default clock_timestamp()
);
create index on private.visitor_codes (made_at);
alter table private.visitor_codes enable row level security;
revoke all on private.visitor_codes from public, anon, authenticated;
comment on table private.visitor_codes is 'Codes for requests without an account. ticket becomes requests.request, so one code stores one request at most.';
comment on column private.visitor_codes.network is 'The internet address the code was asked from, only to limit how many one place can ask for.';

-- Makes a code for the requests function to email. The limits keep strangers' inboxes from being
-- filled, and leave enough of Gmail's daily emails for the reminders and approvals.
create function public.start_visitor_request(p_email text, p_network text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_email   text := lower(trim(p_email));
  v_code    text := lpad((('x' || encode(extensions.gen_random_bytes(6), 'hex'))::bit(48)::bigint % 1000000)::text, 6, '0');
  v_network inet;
  v_ticket  uuid;
begin
  if v_email is null or char_length(v_email) > 190 or v_email !~ '^[^\s@,;:<>()"\\]+@[^\s@,;:<>()"\\]+\.[^\s@,;:<>()"\\]+$' then
    return jsonb_build_object('status', 'email_bad');
  end if;
  begin
    v_network := p_network::inet;
    -- One home or phone has a whole block of the newer, longer addresses.
    if family(v_network) = 6 then v_network := network(set_masklen(v_network, 64)); end if;
  exception when others then v_network := null; -- Unknown ones share one limit.
  end;

  perform pg_advisory_xact_lock(hashtextextended('visitor_codes', 0));
  delete from private.visitor_codes where made_at < now() - interval '1 day';
  if exists (select from private.visitor_codes where email = v_email and made_at > now() - interval '1 minute') then
    return jsonb_build_object('status', 'too_soon');
  end if;
  if (select count(*) from private.visitor_codes where email = v_email) >= 5 then
    return jsonb_build_object('status', 'too_many');
  end if;
  if (select count(*) from private.visitor_codes where network is not distinct from v_network and made_at > now() - interval '1 hour') >= 20
    or (select count(*) from private.visitor_codes where made_at > now() - interval '1 hour') >= 40
    or (select count(*) from private.visitor_codes) >= 120 then
    return jsonb_build_object('status', 'busy');
  end if;
  insert into private.visitor_codes (email, network, code_hash)
  values (v_email, v_network, extensions.crypt(v_code, extensions.gen_salt('bf', 8))) returning ticket into v_ticket;
  return jsonb_build_object('status', 'ok', 'ticket', v_ticket, 'code', v_code, 'email', v_email);
end $$;

-- Stores the request once the code is right. The email address is the one the code went to, whatever
-- else is sent along. Sending the same form again gives back the same request.
create function public.confirm_visitor_request(p_ticket uuid, p_code text, p_first text, p_middle text, p_surname text, p_contact text,
  p_item text, p_quantity integer, p_unit text, p_purpose text, p_return_date date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_ticket private.visitor_codes;
  v_new    public.requests;
  v_first  boolean := false;
begin
  -- Locked, so guesses sent at the same time are counted one by one.
  select * into v_ticket from private.visitor_codes where ticket = p_ticket for update;
  if v_ticket.ticket is null or v_ticket.tries >= 5 or v_ticket.made_at < now() - interval '1 hour' then
    return jsonb_build_object('status', 'code_old');
  end if;
  if extensions.crypt(coalesce(p_code, ''), v_ticket.code_hash) <> v_ticket.code_hash then
    update private.visitor_codes set tries = tries + 1 where ticket = p_ticket;
    return jsonb_build_object('status', case when v_ticket.tries >= 4 then 'code_old' else 'code_wrong' end);
  end if;

  select * into v_new from public.requests where request = p_ticket;
  if v_new.id is null then
    if p_return_date is null or not private.good_date(p_return_date) then return jsonb_build_object('status', 'bad_date'); end if;
    insert into public.requests (request, no_account, first_name, middle_name, surname, contact_number, email, item_name, quantity, unit, purpose, return_date, copied_at)
    values (p_ticket, true, private.name_case(p_first), private.name_case(p_middle), private.name_case(p_surname), private.mobile(p_contact), v_ticket.email,
      private.tidy(p_item), p_quantity, private.tidy(p_unit), private.sentence_case(p_purpose), p_return_date, now()) -- The function emails its one copy now.
    returning * into v_new;
    v_first := true;
    insert into private.activity (kind, actor, about, details)
    values ('request_stored', v_new.requestor || ' (no account)', v_new.item_name || ' (' || v_new.code || ')', v_new.quantity || ' ' || v_new.unit || ' for ' || v_new.requestor);
  end if;
  return jsonb_build_object('status', 'ok', 'first_time', v_first, 'code', v_new.code, 'first_name', v_new.first_name, 'requestor', v_new.requestor,
    'email', v_new.email, 'contact_number', v_new.contact_number, 'item_name', v_new.item_name, 'quantity', v_new.quantity,
    'unit', v_new.unit, 'purpose', v_new.purpose, 'return_date', v_new.return_date);
end $$;

revoke all on function public.start_visitor_request(text, text),
  public.confirm_visitor_request(uuid, text, text, text, text, text, text, integer, text, text, date) from public, anon, authenticated;
grant execute on function public.start_visitor_request(text, text),
  public.confirm_visitor_request(uuid, text, text, text, text, text, text, integer, text, text, date) to service_role;

-- The backup says "No account" in the Asked column. Only that one part of make_backup() changes, and
-- nothing at all if it is not there exactly once.
do $$
declare
  v_old text := 'case when q.in_person then ''In person'' else ''Online'' end as asked';
  v_whole text := pg_get_functiondef('public.make_backup()'::regprocedure);
begin
  if (length(v_whole) - length(replace(v_whole, v_old, ''))) / length(v_old) <> 1 then
    raise exception 'make_backup() is not the one this expects.';
  end if;
  execute replace(v_whole, v_old, 'case when q.in_person then ''In person'' when q.no_account then ''No account'' else ''Online'' end as asked');
end $$;
