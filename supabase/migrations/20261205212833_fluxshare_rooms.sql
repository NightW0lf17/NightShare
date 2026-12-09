create schema if not exists flux_private;
revoke all on schema flux_private from public;
grant usage on schema flux_private to authenticated;

create table flux_private.rooms (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  invite_code text unique not null,
  expires_at timestamptz not null default (now() + interval '90 seconds')
);

create index flux_rooms_owner on flux_private.rooms(owner_id);
create index flux_rooms_expiry on flux_private.rooms(expires_at);

create table flux_private.members (
  room_id uuid not null references flux_private.rooms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  primary key (room_id, user_id)
);

create index flux_members_user on flux_private.members(user_id);

alter table flux_private.rooms enable row level security;
alter table flux_private.members enable row level security;

create function flux_private.create_room()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  room flux_private.rooms;
begin
  if (select auth.uid()) is null then
    raise exception 'Autenticação necessária' using errcode = '42501';
  end if;
  insert into flux_private.rooms (owner_id, invite_code)
  values (auth.uid(), replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
  returning * into room;
  return jsonb_build_object('id', room.id, 'invite', room.invite_code);
end;
$$;

create function flux_private.join_room(invite text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  found_room uuid;
  caller uuid := auth.uid();
begin
  if caller is null or invite is null or invite !~ '^[a-f0-9]{64}$' then
    return null;
  end if;
  select id into found_room
    from flux_private.rooms
    where invite_code = invite and expires_at > now()
    for key share;
  if found_room is not null then
    insert into flux_private.members(room_id, user_id) values (found_room, caller)
    on conflict do nothing;
  end if;
  return found_room;
end;
$$;

create function flux_private.renew_room(target uuid)
returns boolean language sql security definer set search_path = '' as $$
  with renewed as (
    update flux_private.rooms set expires_at = now() + interval '90 seconds'
    where id = target and owner_id = (select auth.uid()) and expires_at > now()
    returning 1
  )
  select exists (select 1 from renewed);
$$;

create function flux_private.end_room(target uuid)
returns void language sql security definer set search_path = '' as $$
  delete from flux_private.rooms where id = target and owner_id = (select auth.uid());
$$;

create function flux_private.permits_topic(topic text, sending boolean)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from flux_private.rooms r
    left join flux_private.members m on m.room_id = r.id and m.user_id = (select auth.uid())
    where r.id = case when topic ~ '^fluxshare:[a-f0-9-]{36}:(host|viewer)$'
          and split_part(topic, ':', 2) ~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
          then split_part(topic, ':', 2)::uuid end
      and r.expires_at > now()
      and (
        (r.owner_id = (select auth.uid()) and (not sending or split_part(topic, ':', 3) = 'host'))
        or (m.user_id is not null and (not sending or split_part(topic, ':', 3) = 'viewer'))
      )
  );
$$;

create function public.flux_create()
returns jsonb language sql security invoker set search_path = '' as $$
  select flux_private.create_room();
$$;
create function public.flux_join(invite_code text)
returns uuid language sql security invoker set search_path = '' as $$
  select flux_private.join_room(invite_code);
$$;
create function public.flux_renew(room_id uuid)
returns boolean language sql security invoker set search_path = '' as $$
  select flux_private.renew_room(room_id);
$$;
create function public.flux_end(room_id uuid)
returns void language sql security invoker set search_path = '' as $$
  select flux_private.end_room(room_id);
$$;

revoke execute on all functions in schema flux_private from public, anon, authenticated;
grant execute on all functions in schema flux_private to authenticated;
revoke execute on function public.flux_create(), public.flux_join(text), public.flux_renew(uuid),
  public.flux_end(uuid) from public, anon, authenticated;
grant execute on function public.flux_create(), public.flux_join(text), public.flux_renew(uuid),
  public.flux_end(uuid) to authenticated;

create policy "FluxShare members receive broadcast"
on realtime.messages for select to authenticated
using (extension = 'broadcast' and flux_private.permits_topic((select realtime.topic()), false));

create policy "FluxShare hosts and viewers broadcast in their direction"
on realtime.messages for insert to authenticated
with check (extension = 'broadcast' and flux_private.permits_topic((select realtime.topic()), true));
