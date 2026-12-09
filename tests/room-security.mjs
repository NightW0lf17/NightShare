import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = process.argv[2];
assert.ok(dir, 'Pass the temporary @electric-sql/pglite package directory.');
const { PGlite } = await import(pathToFileURL(join(dir, 'dist/index.js')).href);
const { pgcrypto } = await import(pathToFileURL(join(dir, 'dist/contrib/pgcrypto.js')).href);
const db = new PGlite({ extensions: { pgcrypto } });
const [owner, viewer, stranger, extra] = Array.from({ length: 4 }, (_, i) => '00000000-0000-4000-8000-00000000000' + (i + 1));

async function asUser(user, sql, params = [], topic = '') {
  return db.transaction(async tx => {
    await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [user]);
    await tx.query("select set_config('realtime.topic',$1,true)", [topic]);
    await tx.exec('set local role authenticated');
    return (await tx.query(sql, params)).rows[0]?.result;
  });
}
const access = (actor, invite, password = null, room = null) =>
  asUser(actor, 'select flux_access($1,$2,$3) result', [invite, password, room]);
const manage = (actor, room, action, options = {}) =>
  asUser(actor, 'select flux_manage($1,$2,$3) result', [room, action, JSON.stringify(options)]);
const emit = (actor, room, event) =>
  asUser(actor, 'select flux_emit($1,$2) result', [room, JSON.stringify(event)]);
const checkStatus = (result, status) => assert.equal(result.status, status);

try {
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
      'select nullif(current_setting(''request.jwt.claim.sub'', true), '''')::uuid';
    create schema realtime;
    grant usage on schema realtime, auth to authenticated, anon;
    create table realtime.messages (extension text, topic text, payload jsonb);
    alter table realtime.messages enable row level security;
    grant select, insert on realtime.messages to authenticated;
    create function realtime.topic() returns text language sql stable as
      'select current_setting(''realtime.topic'',true)';
    create function realtime.send(payload jsonb, event text, topic text, private boolean)
      returns void language sql as 'insert into realtime.messages values (''broadcast'',topic,payload)';
    create function public.rls_auto_enable() returns event_trigger language plpgsql security definer
      set search_path = '' as 'begin return; end;';
    create event trigger fixture_rls_auto_enable on ddl_command_end execute function public.rls_auto_enable();
  `);
  for (const user of [owner, viewer, stranger, extra]) await db.query('insert into auth.users values($1)', [user]);
  for (const filename of ['20261205212833_fluxshare_rooms.sql', '20261209184131_nightshare_room_security.sql',
    '20261209190909_audit_restrict_rls_event_helper.sql']) {
    await db.exec(await readFile(new URL('../supabase/migrations/' + filename, import.meta.url), 'utf8'));
  }
  assert.equal((await db.query("select has_function_privilege('anon','public.rls_auto_enable()','EXECUTE') as allowed")).rows[0].allowed, false);
  assert.equal((await db.query("select has_function_privilege('authenticated','public.rls_auto_enable()','EXECUTE') as allowed")).rows[0].allowed, false);
  assert.equal((await db.query("select count(*)::int n from pg_event_trigger where evtname='fixture_rls_auto_enable'")).rows[0].n, 1);

  const room = await asUser(owner, 'select flux_create() result');
  const second = await asUser(owner, 'select flux_create() result');
  assert.notEqual(room.id, second.id);
  checkStatus(await access(stranger, 'a'.repeat(64)), 'invalid');
  const open = await access(viewer, room.invite);
  checkStatus(open, 'ok');
  checkStatus(await manage(viewer, room.id, 'rotate'), 'forbidden');
  checkStatus(await access(viewer, null, null, second.id), 'forbidden');
  await assert.rejects(() => asUser(viewer, 'select flux_join($1) result', [room.invite]), /permission denied/i);
  await assert.rejects(() => asUser(viewer, 'select * from flux_private.rooms'), /permission denied/i);
  const epoch = '10000000-0000-4000-8000-000000000001';
  assert.equal(await emit(stranger, room.id, { type: 'hello', to: 'host', epoch }), false);
  assert.equal(await emit(viewer, room.id, { type: 'hello', to: 'host', epoch }), true);
  assert.equal(await emit(viewer, room.id, { type: 'answer', to: 'host', epoch, data: {} }), false);
  assert.equal(await emit(viewer, room.id, { type: 'ice', to: 'host', epoch, data: { candidate: 'candidate:' + 'x'.repeat(3000) } }), false);
  for (let i = 0; i < 47; i++) assert.equal(await emit(viewer, room.id, { type: 'hello', to: 'host', epoch }), true);
  assert.equal(await emit(viewer, room.id, { type: 'hello', to: 'host', epoch }), false);
  const ownerTopic = 'nightshare-secure:' + room.id + ':owner';
  const viewerTopic = 'nightshare-secure:' + open.ticket + ':viewer';
  const canRead = (actor, topic) => asUser(actor, 'select flux_private.can_receive($1) result', [topic]);
  assert.equal(await canRead(owner, ownerTopic), true);
  assert.equal(await canRead(viewer, ownerTopic), false);
  assert.equal(await canRead(stranger, viewerTopic), false);
  assert.equal(await canRead(viewer, viewerTopic), true);
  assert.equal(await asUser(owner, 'select count(*)::int result from realtime.messages', [], ownerTopic), 48);
  assert.equal(await asUser(viewer, 'select count(*)::int result from realtime.messages', [], ownerTopic), 0);
  assert.equal(await asUser(owner, 'select count(*)::int result from realtime.messages', [], viewerTopic), 0);
  await assert.rejects(() => asUser(viewer, "insert into realtime.messages values('broadcast',$1,'{}') returning true result", [ownerTopic]), /row.level security/i);
  const relayed = (await db.query("select payload from realtime.messages where payload->>'type'='hello' limit 1")).rows;
  assert.equal(relayed[0].payload.from, open.ticket);

  checkStatus(await manage(owner, room.id, 'password', { password: 'senha de teste' }), 'ok');
  const hash = (await db.query('select password_hash from flux_private.rooms where id=$1', [room.id])).rows[0].password_hash;
  assert.match(hash, /^\$2[aby]\$/);
  checkStatus(await access(stranger, room.invite), 'password');
  for (let attempt = 0; attempt < 5; attempt++) checkStatus(await access(stranger, room.invite, 'incorreta'), 'wrong_password');
  checkStatus(await access(stranger, room.invite, 'senha de teste'), 'throttled');
  checkStatus(await manage(owner, room.id, 'settings', { limit: 1, chat: true, locked: false }), 'ok');
  checkStatus(await access(extra, room.invite, 'senha de teste'), 'full');
  await asUser(viewer, 'select flux_release($1) result', [room.id]);
  checkStatus(await access(extra, room.invite, 'senha de teste'), 'ok');
  checkStatus(await manage(owner, room.id, 'settings', { limit: 3, chat: false, locked: true }), 'ok');
  checkStatus(await access(stranger, room.invite), 'locked');
  checkStatus(await access(viewer, null, null, room.id), 'ok');
  const rotated = await manage(owner, room.id, 'rotate');
  assert.notEqual(rotated.invite, room.invite);
  checkStatus(await access(stranger, room.invite), 'rotated');
  checkStatus(await access(viewer, room.invite), 'ok');
  checkStatus(await manage(owner, room.id, 'kick', { ticket: open.ticket }), 'ok');
  assert.equal(await canRead(viewer, viewerTopic), false);
  checkStatus(await access(viewer, rotated.invite), 'kicked');
  checkStatus(await manage(owner, room.id, 'kick_all'), 'ok');
  checkStatus(await access(extra, rotated.invite), 'kicked');

  await db.query("update flux_private.rooms set expires_at=now()-interval '2 hours' where id=$1", [room.id]);
  checkStatus(await access(stranger, rotated.invite), 'expired');
  await db.exec('select flux_private.prune_rooms()');
  checkStatus(await access(stranger, rotated.invite), 'invalid');
  checkStatus(await access(stranger, second.invite), 'ok');
  await asUser(owner, 'select flux_end($1) result', [second.id]);
  checkStatus(await access(stranger, second.invite), 'expired');
  console.log('PostgreSQL checks passed for authentication, passwords, quotas, recovery, revocation, RLS and cleanup.');
} catch (error) {
  console.error(error.message, error.code ?? '', error.position ?? '');
  process.exitCode = 1;
} finally { await db.close(); }
