-- This optional dashboard helper is an event trigger target, not an application RPC.
do $$
begin
  if exists (
    select 1
    from pg_catalog.pg_proc p
    join pg_catalog.pg_event_trigger t on t.evtfoid = p.oid
    where p.oid = pg_catalog.to_regprocedure('public.rls_auto_enable()')
      and p.prorettype = 'pg_catalog.event_trigger'::pg_catalog.regtype
  ) then
    revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
  end if;
end;
$$;
