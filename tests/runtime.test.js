import assert from 'node:assert/strict';
import test from 'node:test';
import { roomRequest, signaling } from '../src/backend.js';
import { createPeer } from '../src/peer.js';
import { normalizePreferences } from '../src/profiles.js';

const ticket = '12345678-1234-4234-8234-123456789012';
const epoch = '23456789-1234-4234-8234-123456789012';

test('room RPCs have a deadline and do not expose provider errors', async () => {
  const client = { rpc() {
    return { abortSignal(signal) {
      assert.ok(signal instanceof AbortSignal);
      return Promise.resolve({ error: { message: 'internal provider details' } });
    } };
  } };
  await assert.rejects(roomRequest(client, 'flux_access'), { message: 'Não foi possível concluir a operação da sala.' });
});

test('viewer relay rejects messages outside its ticket or negotiation epoch', async () => {
  let receive, sent, removed = false;
  const channel = {
    on(_type, _filter, callback) { receive = callback; },
    subscribe(callback) { callback('SUBSCRIBED'); },
  };
  const client = {
    channel(name, options) {
      assert.equal(name, 'nightshare-secure:' + ticket + ':viewer');
      assert.equal(options.config.private, true);
      return channel;
    },
    rpc(_method, args) {
      sent = args.envelope;
      return { abortSignal: async () => ({ data: true }) };
    },
    async removeChannel(value) { assert.equal(value, channel); removed = true; },
  };
  const messages = [];
  const relay = signaling(client, ticket, message => messages.push(message), () => {}, 'viewer', ticket);
  await relay.joined;
  await relay.send({ from: epoch, to: 'host', type: 'hello' });
  assert.deepEqual(sent, { to: 'host', type: 'hello', data: undefined, epoch });
  const offer = { type: 'offer', from: 'host', to: ticket, epoch, data: { type: 'offer', sdp: 'v=0' } };
  receive({ payload: { ...offer, epoch: ticket } });
  receive({ payload: { ...offer, from: 'viewer' } });
  receive({ payload: { ...offer, to: epoch } });
  receive({ payload: offer });
  assert.deepEqual(messages, [{ ...offer, to: epoch }]);
  await relay.close();
  receive({ payload: offer });
  assert.equal(messages.length, 1);
  assert.equal(removed, true);
});

test('late ICE signaling errors do not call peer teardown', async t => {
  class StubPeer {
    close() { this.closed = true; }
  }
  const Native = globalThis.RTCPeerConnection;
  globalThis.RTCPeerConnection = StubPeer;
  t.after(() => {
    if (Native) globalThis.RTCPeerConnection = Native;
    else delete globalThis.RTCPeerConnection;
  });
  let sends = 0, failures = 0;
  const peer = createPeer(async type => { if (type === 'ice') { sends++; throw new Error('outage'); } }, () => { failures++; });
  await peer.sendDescription('offer', { type: 'offer', sdp: 'v=0' });
  peer.connection.onicecandidate({ candidate: { candidate: 'candidate:test', toJSON: () => ({}) } });
  peer.connection.onicecandidate({ candidate: { candidate: '', toJSON: () => ({}) } });
  await Promise.resolve();
  assert.equal(sends, 1);
  assert.equal(failures, 0);
  peer.close();
  assert.equal(peer.connection.onicecandidate, null);
  assert.equal(peer.connection.closed, true);
});

test('corrupt preferences do not prevent startup', () => {
  const corrupt = { toString: null };
  assert.deepEqual(normalizePreferences({ quality: corrupt, fps: corrupt, profile: corrupt, bitrate: '0' }),
    { quality: '1080', fps: '60', profile: 'video', bitrate: 'auto', audio: true });
});


test('local ICE waits for the offer or answer to be delivered', async t => {
  const Native = globalThis.RTCPeerConnection;
  globalThis.RTCPeerConnection = class { close() {} };
  t.after(() => { if (Native) globalThis.RTCPeerConnection = Native; else delete globalThis.RTCPeerConnection; });
  const sent = [];
  let delivered;
  const peer = createPeer(async type => {
    sent.push(type);
    if (type === 'offer') await new Promise(resolve => { delivered = resolve; });
  }, error => { throw error; });
  const candidate = { candidate: 'candidate:test', toJSON: () => ({ candidate: 'candidate:test' }) };
  peer.connection.onicecandidate({ candidate });
  const offer = peer.sendDescription('offer', { type: 'offer', sdp: 'v=0' });
  peer.connection.onicecandidate({ candidate });
  assert.deepEqual(sent, ['offer']);
  delivered();
  await offer;
  assert.deepEqual(sent, ['offer', 'ice', 'ice']);
  peer.close();
});
