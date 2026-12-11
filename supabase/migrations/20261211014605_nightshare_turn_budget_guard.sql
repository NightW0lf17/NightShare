create schema if not exists nightshare_guard;
revoke all on schema nightshare_guard from public, anon, authenticated;
grant usage on schema nightshare_guard to service_role;
create table if not exists nightshare_guard.turn_grants (
 id bigint generated always as identity primary key,
 user_id uuid not null,
 issued_at timestamptz not null default now()
);
alter table nightshare_guard.turn_grants enable row level security;
revoke all on nightshare_guard.turn_grants from public, anon, authenticated;
grant select, insert, delete on nightshare_guard.turn_grants to service_role;
grant usage, select on all sequences in schema nightshare_guard to service_role;
create index if not exists turn_grants_issued_at on nightshare_guard.turn_grants(issued_at);
create or replace function public.nightshare_turn_reserve(p_user uuid)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
 if p_user is null then return false; end if;
 perform pg_catalog.pg_advisory_xact_lock(829551703::bigint);
 delete from nightshare_guard.turn_grants where issued_at < now() - interval '24 hours';
 if (select count(*) from nightshare_guard.turn_grants where issued_at > now() - interval '2 hours 5 minutes') >= 10
 or (select count(*) from nightshare_guard.turn_grants) >= 40
 or (select count(*) from nightshare_guard.turn_grants where user_id = p_user and issued_at > now() - interval '1 hour') >= 3
 then return false; end if;
 insert into nightshare_guard.turn_grants(user_id) values (p_user);
 return true;
end $$;
revoke all on function public.nightshare_turn_reserve(uuid) from public, anon, authenticated;
grant execute on function public.nightshare_turn_reserve(uuid) to service_role;
