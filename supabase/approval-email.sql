-- BFP Logistics Database System: tells people by email that they are approved.
-- Run once, after approval.sql, in the Supabase SQL Editor.
-- The accounts function calls this with the Super admin's own sign-in. It gives the
-- details for the email only when this call is the one that approved the person.
create function public.approve_account(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := private.require_superadmin();
  v_person public.profiles := private.require_account(p_id);
begin
  if v_person.access <> 'waiting' then
    raise exception 'not_waiting' using errcode = '22023';
  end if;
  perform public.set_access(p_id, 'user');
  return jsonb_build_object('first_name', v_person.first_name, 'username', v_person.username,
    'email', (select email from auth.users where id = p_id));
end $$;
revoke all on function public.approve_account(uuid) from public, anon;
grant execute on function public.approve_account(uuid) to authenticated;
