-- BFP Logistics Database System: limits for wrong passwords and emailed codes that one stranger can't turn against others.
-- Run once, after account-details.sql, in the Supabase SQL Editor.
-- Before this, five wrong passwords locked a username for everyone, so anyone who knew the Super admin's
-- username could keep them out. Now only the internet connection that guessed wrong has to wait.

alter table private.failed_sign_ins add column network inet;
create index on private.failed_sign_ins (network, attempted_at);
comment on column private.failed_sign_ins.network is 'The internet connection it came from, or null when unknown. Removed after a day.';

-- An internet address as one connection. One home or office has a whole block of the newer, longer
-- addresses (IPv6), so those count as one. Anything that is not an address gives null.
create function private.network_of(p_address text) returns inet
language plpgsql immutable set search_path = '' as $$
declare v_address inet;
begin
  v_address := trim(p_address)::inet;
  return case when family(v_address) = 6 then network(set_masklen(v_address, 48)) else v_address end;
exception when others then
  return null;
end $$;

-- The connection the website was called from. Cloudflare, in front of Supabase, writes this header itself.
-- x-forwarded-for is not used, because a caller can fill it in with any address.
create function private.caller_network() returns inet
language sql stable set search_path = '' as $$
  select private.network_of(nullif(current_setting('request.headers', true), '')::json ->> 'cf-connecting-ip');
$$;
revoke all on function private.network_of(text), private.caller_network() from public;

-- Wrong passwords within 15 minutes:
--   5 for a username from one connection, so guessing is slow and nobody else is locked out;
--   30 from one connection for all usernames, so it can't try one password on everybody;
--   50 for a username from everywhere, in case someone uses many connections.
create or replace function public.check_sign_in(p_username text, p_password text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_name    text := lower(left(trim(coalesce(p_username, '')), 50));
  v_network inet := private.caller_network();
  v_email   text;
  v_hash    text;
  v_waiting boolean;
begin
  -- One at a time for a username and for a connection, so tries sent together are all counted.
  perform pg_advisory_xact_lock(hashtextextended('sign_in:' || v_name, 0));
  if v_network is not null then
    perform pg_advisory_xact_lock(hashtextextended('sign_in_from:' || v_network, 0));
  end if;
  delete from private.failed_sign_ins where attempted_at < now() - interval '1 day';

  if (select count(*) filter (where network is not distinct from v_network) >= 5 or count(*) >= 50
      from private.failed_sign_ins
      where username = v_name and attempted_at > now() - interval '15 minutes')
    or (select count(*) >= 30
      from private.failed_sign_ins
      where network = v_network and attempted_at > now() - interval '15 minutes') then
    return jsonb_build_object('status', 'locked');
  end if;

  select u.email, u.encrypted_password, p.access = 'waiting' and u.email_confirmed_at is not null
  into v_email, v_hash, v_waiting
  from public.profiles p join auth.users u on u.id = p.id
  where lower(p.username) = v_name;

  -- Unknown usernames do the same work, so timing does not reveal them.
  if v_hash is null or v_hash = '' then
    perform extensions.crypt(coalesce(p_password, ''), extensions.gen_salt('bf', 10));
  elsif extensions.crypt(coalesce(p_password, ''), v_hash) = v_hash then
    -- Only this connection starts again from zero. Someone guessing elsewhere does not.
    delete from private.failed_sign_ins where username = v_name and network is not distinct from v_network;
    if v_waiting then return jsonb_build_object('status', 'waiting'); end if;
    return jsonb_build_object('status', 'ok', 'email', v_email);
  end if;

  insert into private.failed_sign_ins (username, network) values (v_name, v_network);
  return jsonb_build_object('status', 'wrong');
end $$;

-- The activity log says once that a connection has to wait, and which one it is.
create or replace function private.log_lock() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  select id into v_id from public.profiles where lower(username) = new.username;
  if v_id is not null and (select count(*) from private.failed_sign_ins
      where username = new.username and network is not distinct from new.network
        and attempted_at > now() - interval '15 minutes') = 5 then
    perform private.log('locked', v_id, null, 'Internet address: ' || coalesce(host(new.network), 'unknown'));
  end if;
  return new;
end $$;

-- The function from no-account-requests.sql. New: one connection gets 40 codes a day at most, so it
-- can't use up the 120 for everyone.
create or replace function public.start_visitor_request(p_email text, p_network text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_email   text := lower(trim(p_email));
  v_code    text := lpad((('x' || encode(extensions.gen_random_bytes(6), 'hex'))::bit(48)::bigint % 1000000)::text, 6, '0');
  v_network inet := private.network_of(p_network); -- Unknown ones share one limit.
  v_ticket  uuid;
begin
  if v_email is null or char_length(v_email) > 190 or v_email !~ '^[^\s@,;:<>()"\\]+@[^\s@,;:<>()"\\]+\.[^\s@,;:<>()"\\]+$' then
    return jsonb_build_object('status', 'email_bad');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('visitor_codes', 0));
  delete from private.visitor_codes where made_at < now() - interval '1 day';
  if exists (select from private.visitor_codes where email = v_email and made_at > now() - interval '1 minute') then
    return jsonb_build_object('status', 'too_soon');
  end if;
  if (select count(*) from private.visitor_codes where email = v_email) >= 5 then
    return jsonb_build_object('status', 'too_many');
  end if;
  if (select count(*) filter (where made_at > now() - interval '1 hour') >= 20 or count(*) >= 40
      from private.visitor_codes where network is not distinct from v_network)
    or (select count(*) filter (where made_at > now() - interval '1 hour') >= 40 or count(*) >= 120
      from private.visitor_codes) then
    return jsonb_build_object('status', 'busy');
  end if;
  insert into private.visitor_codes (email, network, code_hash)
  values (v_email, v_network, extensions.crypt(v_code, extensions.gen_salt('bf', 8))) returning ticket into v_ticket;
  return jsonb_build_object('status', 'ok', 'ticket', v_ticket, 'code', v_code, 'email', v_email);
end $$;
