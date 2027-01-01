-- BFP Logistics Database System: capital letters in names, and a copy of each request by email.
-- Run once, after requests-only.sql, in the Supabase SQL Editor.
-- Whatever was typed, the item name, the borrower and the returner are stored with a capital at the
-- start of each word. The records that are there already get the same. Nothing else about them changes.

-- These stay in capitals, also when everything was typed in capitals. js/records.js has the same list.
create function private.short_names() returns text[]
language sql immutable set search_path = '' as $$
  select array['BFP', 'SCBA', 'PPE', 'PNP', 'AFP', 'LGU', 'DRRM', 'MDRRMO', 'MSWDO', 'EMS', 'AED', 'CPR', 'LED', 'ABC', 'AFFF', 'PVC'];
$$;

-- The same as in requests-only.sql, with the list above.
create or replace function private.name_case(p_text text) returns text
language sql stable set search_path = '' as $$
  select string_agg(case
    when t ~* '^(ii|iii|iv)$' then upper(t)
    when t = any (private.short_names()) then t
    when t = lower(t) or (t = upper(t) and char_length(t) > 2 and t !~ '^[IVX]+$') then upper(left(t, 1)) || lower(substr(t, 2))
    else t end, '' order by n)
  from regexp_matches(private.tidy(p_text), '[^ ''’.-]+|[ ''’.-]+', 'g') with ordinality as x(m, n), lateral (select m[1] as t) y;
$$;

create or replace function private.sentence_case(p_text text) returns text
language sql stable set search_path = '' as $$
  with whole as (select private.tidy(p_text) as v),
  words as (
    select n, case when v = upper(v) and (v like '% %' or char_length(v) > 4)
      and regexp_replace(t, '[^A-Z]', '', 'g') <> all (private.short_names()) then lower(t) else t end as t
    from whole, regexp_split_to_table(v, ' ') with ordinality as x(t, n)),
  after as (select n, t, n = 1 or lag(t) over (order by n) ~ '[[:alpha:]]{3,}[.!?]$' as starts from words)
  select string_agg(case when starts then substring(t from '^["''(]*') || upper(substr(t, length(substring(t from '^["''(]*')) + 1, 1)) || substr(t, length(substring(t from '^["''(]*')) + 2)
    else t end, ' ' order by n) from after;
$$;

-- fire hose 50 mm becomes Fire Hose 50 mm. Words with their own capitals stay, such as SCBA, and so
-- does a measure after a number.
create function private.item_case(p_text text) returns text
language sql stable set search_path = '' as $$
  with whole as (select private.tidy(p_text) as v),
  words as (
    select n, case when v = upper(v) and (v like '% %' or char_length(v) > 4) and m[1] !~ '[0-9]'
      and regexp_replace(m[1], '[^A-Z]', '', 'g') <> all (private.short_names()) then lower(m[1]) else m[1] end as t
    from whole, regexp_matches(v, '[^ (/"-]+|[ (/"-]+', 'g') with ordinality as x(m, n)),
  after as (select n, t, lag(t, 2) over (order by n) as before from words)
  select string_agg(case when t <> lower(t) or before ~ '^[0-9][0-9.,]*$' and regexp_replace(t, '[^a-z]', '', 'g')
      = any (array['mm', 'cm', 'm', 'km', 'in', 'inch', 'inches', 'ft', 'feet', 'g', 'kg', 'mg', 'lb', 'lbs', 'oz', 'ml', 'l', 'psi', 'v', 'w', 'hp', 'x', 'pcs'])
    then t else upper(left(t, 1)) || substr(t, 2) end, '' order by n) from after;
$$;

-- The tables themselves do it, so it holds for every way a record is stored or edited.
create function private.write_names() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_table_name = 'items' then new.name := private.item_case(new.name);
  elsif tg_table_name = 'requests' then new.item_name := private.item_case(new.item_name);
  elsif tg_table_name = 'issues' then new.borrower := private.name_case(new.borrower);
  elsif tg_table_name = 'returns' then new.returned_by := private.name_case(new.returned_by);
  end if;
  return new;
end $$;
-- They run as the owner of the functions that store records, and nobody else can call it.
revoke all on function private.short_names(), private.item_case(text), private.write_names() from public;
create trigger write_names before insert or update of name on public.items for each row execute function private.write_names();
create trigger write_names before insert or update of item_name on public.requests for each row execute function private.write_names();
create trigger write_names before insert or update of borrower on public.issues for each row execute function private.write_names();
create trigger write_names before insert or update of returned_by on public.returns for each row execute function private.write_names();

-- The records that are there already. The pages that take a name from another record follow by themselves.
update public.items set name = name where name <> private.item_case(name);
update public.requests set item_name = item_name where item_name <> private.item_case(item_name);
update public.issues set borrower = borrower where borrower <> private.name_case(borrower);
update public.returns set returned_by = returned_by where returned_by <> private.name_case(returned_by);

/* The copy of a request. The requests function on Supabase's server asks for it here with the
   person's own sign-in, and emails what this gives back. */

alter table public.requests add column copied_at timestamptz, add column copied_by uuid;
comment on column public.requests.copied_at is 'When its copy was emailed to the requestor. Each request gets one copy at most.';
comment on column public.requests.copied_by is 'The account that stored it, to count how many emails it sent.';

-- Only a request that was just stored gets a copy, and only once. With the limits for each account and
-- each address, nobody can use this to send many emails to strangers.
create function public.claim_copy(p_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_personnel text := private.require_editor();
  v_request public.requests := private.hold_request(p_id, false);
begin
  if v_request.copied_at is not null or v_request.status <> 'waiting' or v_request.requested_at < now() - interval '10 minutes' then
    return jsonb_build_object('status', 'no_copy');
  end if;
  if (select count(*) from public.requests where copied_by = auth.uid() and copied_at > now() - interval '1 hour') >= 60
    or (select count(*) from public.requests where lower(email) = lower(v_request.email) and copied_at > now() - interval '1 day') >= 20 then
    return jsonb_build_object('status', 'too_many');
  end if;
  update public.requests set copied_at = now(), copied_by = auth.uid() where id = p_id;
  return jsonb_build_object('status', 'ok', 'code', v_request.code, 'first_name', v_request.first_name, 'requestor', v_request.requestor,
    'email', v_request.email, 'contact_number', v_request.contact_number, 'item_name', v_request.item_name, 'quantity', v_request.quantity,
    'unit', v_request.unit, 'purpose', v_request.purpose, 'return_date', v_request.return_date);
end $$;
revoke all on function public.claim_copy(bigint) from public, anon;
grant execute on function public.claim_copy(bigint) to authenticated;
