-- Deploy the migration and both clients together after active rooms are closed.
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

alter table flux_private.rooms
  add column password_hash text,
  add column seat_limit smallint not null default 4 check (seat_limit between 1 and 4),
  add column locked boolean not null default false,
  add column chat_enabled boolean not null default false,
  add column password_window timestamptz,
  add column password_failures int not null default 0,
  add column signal_window timestamptz,
  add column signal_count int not null default 0,
  add column viewer_serial int not null default 0;

alter table flux_private.members
  add column ticket uuid not null unique default gen_random_uuid(),
  add column label_number int,
  add column lease_until timestamptz not null default '-infinity',
  add column revoked boolean not null default false,
  add column signal_window timestamptz,
  add column signal_count int not null default 0;
create index flux_members_live on flux_private.members(room_id, lease_until) where not revoked;

create or replace function flux_private.end_room(target uuid)
returns void language sql security definer set search_path = '' as $$
  update flux_private.rooms set expires_at=clock_timestamp()
    where id=target and owner_id=(select auth.uid()) and expires_at>clock_timestamp();
$$;

create table flux_private.retired_invites (
  digest bytea primary key,
  room_id uuid not null references flux_private.rooms(id) on delete cascade
);
create index flux_retired_room on flux_private.retired_invites(room_id);

create table flux_private.password_attempts (
  room_id uuid not null references flux_private.rooms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  window_start timestamptz not null,
  failures int not null,
  primary key (room_id, user_id)
);
create index flux_attempts_expiry on flux_private.password_attempts(window_start);
create index flux_attempts_user on flux_private.password_attempts(user_id);

alter table flux_private.retired_invites enable row level security;
alter table flux_private.password_attempts enable row level security;
revoke all on all tables in schema flux_private from public, anon, authenticated;
revoke execute on function public.flux_join(text), flux_private.join_room(text), flux_private.permits_topic(text, boolean)
  from public, anon, authenticated;

drop policy "FluxShare members receive broadcast" on realtime.messages;
drop policy "FluxShare hosts and viewers broadcast in their direction" on realtime.messages;

create function flux_private.can_receive(topic text)
returns boolean language sql stable security definer set search_path = '' as $$
  select
    exists (select 1 from flux_private.rooms r
      where r.id = case when topic ~ '^nightshare-secure:[0-9a-f-]{36}:owner$'
        and split_part(topic, ':', 2) ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
        then split_part(topic, ':', 2)::uuid end
      and r.owner_id = (select auth.uid()) and r.expires_at > now())
    or exists (select 1 from flux_private.members m join flux_private.rooms r on r.id=m.room_id
      where m.ticket = case when topic ~ '^nightshare-secure:[0-9a-f-]{36}:viewer$'
        and split_part(topic, ':', 2) ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
        then split_part(topic, ':', 2)::uuid end
      and m.user_id = (select auth.uid()) and not m.revoked and m.lease_until > now() and r.expires_at > now());
$$;
create policy "NightShare bound private receiver" on realtime.messages
  for select to authenticated
  using (extension = 'broadcast' and topic = (select realtime.topic())
    and flux_private.can_receive((select realtime.topic())));

-- Client broadcasts cannot impersonate the authenticated RPC relay.
create policy "NightShare server-only relay" on realtime.messages
  as restrictive for insert to anon, authenticated
  with check (coalesce((select realtime.topic()), '') not like 'nightshare-secure:%'
    and coalesce(topic, '') not like 'nightshare-secure:%');

create function flux_private.access_room(invite text, secret text, resume_room uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := auth.uid();
  room flux_private.rooms;
  member flux_private.members;
  attempts flux_private.password_attempts;
  moment timestamptz := clock_timestamp();
  retired boolean := false;
begin
  if caller is null then return '{"status":"forbidden"}'; end if;
  if resume_room is not null then
    select * into room from flux_private.rooms where id=resume_room for update;
    if not found then return '{"status":"expired"}'; end if;
  elsif invite is not null and invite ~ '^[0-9a-f]{64}$' then
    select * into room from flux_private.rooms where invite_code=invite for update;
    if not found then
      select r.* into room from flux_private.retired_invites i join flux_private.rooms r on r.id=i.room_id
        where i.digest=extensions.digest(invite,'sha256') for update of r;
      if not found then return '{"status":"invalid"}'; end if;
      retired := true;
    end if;
  else
    return '{"status":"invalid"}';
  end if;
  moment := clock_timestamp();
  if room.expires_at <= moment then return '{"status":"expired"}'; end if;
  if caller=room.owner_id then return '{"status":"forbidden"}'; end if;
  select * into member from flux_private.members where room_id=room.id and user_id=caller;
  if member.revoked then return '{"status":"kicked"}'; end if;
  if member.user_id is null then
    if retired then return '{"status":"rotated"}'; end if;
    if resume_room is not null then return '{"status":"forbidden"}'; end if;
    if room.locked then return '{"status":"locked"}'; end if;
    if room.password_hash is not null then
      if secret is null or secret='' then return '{"status":"password"}'; end if;
      select * into attempts from flux_private.password_attempts where room_id=room.id and user_id=caller;
      if (attempts.window_start > moment - interval '1 minute' and attempts.failures >= 5)
        or (room.password_window > moment - interval '1 minute' and room.password_failures >= 24)
      then return '{"status":"throttled"}'; end if;
      if octet_length(secret)>72 or extensions.crypt(secret,room.password_hash) is distinct from room.password_hash then
        insert into flux_private.password_attempts as counter (room_id,user_id,window_start,failures)
          values (room.id,caller,moment,1)
          on conflict (room_id,user_id) do update set
            failures=case when counter.window_start > moment - interval '1 minute' then counter.failures+1 else 1 end,
            window_start=case when counter.window_start > moment - interval '1 minute' then counter.window_start else moment end;
        update flux_private.rooms set
          password_failures=case when password_window > moment - interval '1 minute' then password_failures+1 else 1 end,
          password_window=case when password_window > moment - interval '1 minute' then password_window else moment end
          where id=room.id;
        return '{"status":"wrong_password"}';
      end if;
    end if;
  end if;
  if (member.lease_until is null or member.lease_until <= moment) and
    (select count(*) from flux_private.members where room_id=room.id and not revoked and lease_until > moment) >= room.seat_limit
  then return '{"status":"full"}'; end if;
  if member.user_id is null then
    update flux_private.rooms set viewer_serial=viewer_serial+1 where id=room.id returning viewer_serial into room.viewer_serial;
    insert into flux_private.members (room_id,user_id,label_number,lease_until)
      values(room.id,caller,room.viewer_serial,moment + interval '90 seconds') returning * into member;
  else
    update flux_private.members set lease_until=moment + interval '90 seconds' where ticket=member.ticket;
  end if;
  return jsonb_build_object('status','ok','room',room.id,'ticket',member.ticket);
end;
$$;

create function flux_private.release_seat(target uuid)
returns void language sql security definer set search_path = '' as $$
  update flux_private.members set lease_until='-infinity'
    where room_id=target and user_id=(select auth.uid()) and not revoked;
$$;

create function flux_private.manage_room(target uuid, operation text, options jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  room flux_private.rooms;
  member flux_private.members;
  recipient uuid;
  secret text;
begin
  select * into room from flux_private.rooms where id=target and owner_id=auth.uid() and expires_at > clock_timestamp() for update;
  if not found then return '{"status":"forbidden"}'; end if;
  if operation='heartbeat' then
    update flux_private.rooms set expires_at=clock_timestamp()+interval '90 seconds'
      where id=target returning * into room;
  elsif operation='settings' then
    if jsonb_typeof(options->'limit') is distinct from 'number' or options->>'limit' not in ('1','2','3','4')
      or jsonb_typeof(options->'locked') is distinct from 'boolean' or jsonb_typeof(options->'chat') is distinct from 'boolean'
    then return '{"status":"invalid"}'; end if;
    update flux_private.rooms set seat_limit=(options->>'limit')::smallint,
      locked=(options->>'locked')::boolean,chat_enabled=(options->>'chat')::boolean
      where id=target returning * into room;
  elsif operation='password' then
    if coalesce(jsonb_typeof(options->'password'),'missing') not in ('string','null') then return '{"status":"invalid"}'; end if;
    secret := options->>'password';
    if secret is not null and (char_length(secret)<6 or octet_length(secret)>72 or btrim(secret)='') then return '{"status":"invalid"}'; end if;
    update flux_private.rooms set password_hash=case when secret is null then null else extensions.crypt(secret,extensions.gen_salt('bf',10)) end,
      password_failures=0,password_window=null where id=target returning * into room;
    delete from flux_private.password_attempts where room_id=target;
  elsif operation='rotate' then
    insert into flux_private.retired_invites values(extensions.digest(room.invite_code,'sha256'),room.id);
    update flux_private.rooms set invite_code=encode(extensions.gen_random_bytes(32),'hex') where id=target returning * into room;
  elsif operation in ('kick','kick_all') then
    if operation='kick' then
      if coalesce(options->>'ticket','') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then return '{"status":"invalid"}'; end if;
      recipient := (options->>'ticket')::uuid;
    end if;
    for member in update flux_private.members set revoked=true, lease_until='-infinity'
      where room_id=target and not revoked and (operation='kick_all' or ticket=recipient) returning *
    loop
      perform realtime.send(jsonb_build_object('from','host','to',member.ticket,'type','kicked'),'signal','nightshare-secure:'||member.ticket||':viewer',true);
      perform realtime.send(jsonb_build_object('from','server','to','host','type','revoked','ticket',member.ticket),
        'signal','nightshare-secure:'||target||':owner',true);
    end loop;
  elsif operation is distinct from 'status' then
    return '{"status":"invalid"}';
  end if;
  return jsonb_build_object('status','ok','invite',room.invite_code,'limit',room.seat_limit,
    'locked',room.locked,'chat',room.chat_enabled,'protected',room.password_hash is not null,
    'active',(select coalesce(jsonb_agg(ticket),'[]'::jsonb) from flux_private.members
      where room_id=target and not revoked and lease_until>clock_timestamp()));
end;
$$;

create function flux_private.emit_signal(target uuid, envelope jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := auth.uid();
  room flux_private.rooms;
  member flux_private.members;
  moment timestamptz := clock_timestamp();
  kind text := envelope->>'type';
  data jsonb := envelope->'data';
  epoch text := envelope->>'epoch';
  destination text := envelope->>'to';
  owner boolean;
  topic text;
begin
  if caller is null or jsonb_typeof(envelope) is distinct from 'object' or octet_length(envelope::text)>49152 or kind is null then return false; end if;
  select * into room from flux_private.rooms where id=target and expires_at>moment for update;
  if not found then return false; end if;
  moment := clock_timestamp();
  if room.expires_at <= moment then return false; end if;
  owner := room.owner_id=caller;
  if (owner and kind not in ('offer','ice','end','full')) or (not owner and kind not in ('hello','answer','ice','leave')) then return false; end if;
  if kind in ('offer','answer') and (data->>'type' is distinct from kind or jsonb_typeof(data->'sdp') is distinct from 'string'
    or left(data->>'sdp',3) is distinct from 'v=0') then return false; end if;
  if kind='ice' and (jsonb_typeof(data->'candidate') is distinct from 'string' or octet_length(data->>'candidate')>2048
    or left(data->>'candidate',10) is distinct from 'candidate:') then return false; end if;
  if kind not in ('offer','answer','ice') and (data is not null and data<>'null'::jsonb) then return false; end if;
  if kind<>'end' and coalesce(epoch,'') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then return false; end if;

  if owner then
    if room.signal_window > moment - interval '10 seconds' and room.signal_count>=160 and kind<>'end' then return false; end if;
    update flux_private.rooms set
      signal_count=case when signal_window > moment - interval '10 seconds' then signal_count+1 else 1 end,
      signal_window=case when signal_window > moment - interval '10 seconds' then signal_window else moment end where id=target;
    if kind='end' then
      if destination is distinct from '*' then return false; end if;
      for member in select * from flux_private.members where room_id=target and not revoked and lease_until>moment
      loop
        perform realtime.send('{"from":"host","to":"*","type":"end"}','signal','nightshare-secure:'||member.ticket||':viewer',true);
      end loop;
      return true;
    end if;
    if coalesce(destination,'') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then return false; end if;
    select * into member from flux_private.members where room_id=target and ticket=destination::uuid and not revoked and lease_until>moment;
    if not found then return false; end if;
    topic := 'nightshare-secure:'||member.ticket||':viewer';
  else
    if destination is distinct from 'host' then return false; end if;
    select * into member from flux_private.members where room_id=target and user_id=caller and not revoked and lease_until>moment;
    if not found or (member.signal_window > moment - interval '10 seconds' and member.signal_count>=48) then return false; end if;
    update flux_private.members set
      signal_count=case when signal_window > moment - interval '10 seconds' then signal_count+1 else 1 end,
      signal_window=case when signal_window > moment - interval '10 seconds' then signal_window else moment end
      where ticket=member.ticket;
    topic := 'nightshare-secure:'||target||':owner';
  end if;
  perform realtime.send(jsonb_build_object('from',case when owner then 'host' else member.ticket::text end,
    'to',destination,'type',kind,'data',data,'epoch',epoch,'viewer',member.label_number),'signal',topic,true);
  return true;
end;
$$;

create function public.flux_access(invite text default null, password text default null, resume_room uuid default null)
returns jsonb language sql security invoker set search_path = '' as $$ select flux_private.access_room(invite,password,resume_room); $$;
create function public.flux_release(room_id uuid)
returns void language sql security invoker set search_path = '' as $$ select flux_private.release_seat(room_id); $$;
create function public.flux_manage(room_id uuid, operation text, options jsonb default '{}')
returns jsonb language sql security invoker set search_path = '' as $$ select flux_private.manage_room(room_id,operation,options); $$;
create function public.flux_emit(room_id uuid, envelope jsonb)
returns boolean language sql security invoker set search_path = '' as $$ select flux_private.emit_signal(room_id,envelope); $$;

create function flux_private.prune_rooms()
returns void language sql security invoker set search_path = '' as $$
  delete from flux_private.rooms where id in
    (select id from flux_private.rooms where expires_at < now() - interval '1 hour' order by expires_at limit 1000);
  delete from flux_private.password_attempts where window_start < now() - interval '1 hour';
$$;

revoke execute on function flux_private.can_receive(text), flux_private.access_room(text,text,uuid),
  flux_private.release_seat(uuid), flux_private.manage_room(uuid,text,jsonb), flux_private.emit_signal(uuid,jsonb),
  flux_private.prune_rooms(), public.flux_access(text,text,uuid), public.flux_release(uuid),
  public.flux_manage(uuid,text,jsonb), public.flux_emit(uuid,jsonb) from public, anon, authenticated;
grant execute on function flux_private.can_receive(text), flux_private.access_room(text,text,uuid),
  flux_private.release_seat(uuid), flux_private.manage_room(uuid,text,jsonb), flux_private.emit_signal(uuid,jsonb),
  public.flux_access(text,text,uuid), public.flux_release(uuid), public.flux_manage(uuid,text,jsonb),
  public.flux_emit(uuid,jsonb) to authenticated;

do $$
begin
  if exists(select 1 from pg_extension where extname='pg_cron') then
    perform cron.schedule('nightshare-prune-expired','*/15 * * * *','select flux_private.prune_rooms()');
  end if;
end;
$$;
