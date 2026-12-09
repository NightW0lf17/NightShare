import { connectBackend, roomRequest, signaling } from './backend.js';
import { createPeer } from './peer.js';
import { profileFor } from './profiles.js';

const maxViewers = 4;
let current;
let phase = 'idle';
let message = 'Pronto para compartilhar.';
let busy = false;
function publish(next, text) {
  phase = next;
  message = text;
  chrome.runtime.sendMessage({ target: 'worker', action: 'state', phase }).catch(() => {});
}
function snapshot() {
  const session = current;
  const tracks = session?.stream?.getTracks() || [];
  const video = tracks.find(t => t.kind === 'video' && t.readyState === 'live');
  const actual = video?.getSettings() || {};
  return {
    phase, message, link: session?.link || '', startedAt: session?.startedAt || 0,
    viewers: session ? [...session.peers.values()].filter(p => p.connection.connectionState === 'connected').length : 0,
    audio: tracks.some(t => t.kind === 'audio' && t.readyState === 'live'),
    source: video?.label || '', width: actual.width || 0, height: actual.height || 0, fps: actual.frameRate || 0,
    prefs: session?.prefs,
  };
}
function removePeer(session, id, peer = session.peers.get(id)) {
  if (!peer || session.peers.get(id) !== peer) return;
  session.peers.delete(id);
  clearTimeout(peer.timeout);
  peer.connection.onconnectionstatechange = null;
  peer.close();
}
async function setVideoLimits(sender, profile) {
  const params = sender.getParameters();
  if (!params.encodings?.length) return;
  params.encodings[0].maxBitrate = profile.bitrate;
  params.encodings[0].maxFramerate = profile.fps;
  params.degradationPreference = 'maintain-resolution';
  await sender.setParameters(params).catch(() => {});
}
function handleSignal(session, incoming) {
  if (current !== session || !incoming || incoming.to !== 'host') return;
  const { from, type, data } = incoming;
  if (typeof from !== 'string' || !/^[a-f0-9-]{36}$/.test(from)) return;
  let peer = session.peers.get(from);
  if (type === 'hello') {
    if (peer) return;
    const send = (kind, payload) => session.signal.send({ from: 'host', to: from, type: kind, data: payload });
    if (session.peers.size >= maxViewers) { send('full').catch(() => {}); return; }
    peer = createPeer(send, () => removePeer(session, from, peer));
    session.peers.set(from, peer);
    const pc = peer.connection;
    peer.timeout = setTimeout(() => removePeer(session, from, peer), 25_000);
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') clearTimeout(peer.timeout);
      if (pc.connectionState === 'disconnected') {
        clearTimeout(peer.timeout);
        peer.timeout = setTimeout(() => removePeer(session, from, peer), 10_000);
      }
      if (['failed','closed'].includes(pc.connectionState)) removePeer(session, from, peer);
    };
    // Allocate both senders, even when the source has no audio. Switching uses replaceTrack, not a new room.
    const video = session.stream.getVideoTracks()[0];
    const audio = session.stream.getAudioTracks()[0];
    peer.video = pc.addTransceiver(video, { direction: 'sendonly', streams: [session.stream] }).sender;
    peer.audio = pc.addTransceiver(audio || 'audio', { direction: 'sendonly', streams: [session.stream] }).sender;
    peer.enqueue(async () => {
      await pc.setLocalDescription(await pc.createOffer());
      await setVideoLimits(peer.video, session.profile);
      await send('offer', pc.localDescription.toJSON());
    });
  }
  if (!peer) return;
  if (type === 'answer' && data?.type === 'answer') peer.enqueue(() => peer.remote(data));
  if (type === 'ice' && data) peer.enqueue(() => peer.ice(data));
  if (type === 'leave') removePeer(session, from);
}
function release(stream) { stream?.getTracks().forEach(track => track.stop()); }
async function acquire(source, profile) {
  if (!source?.streamId) throw new Error('Selecione uma fonte no navegador.');
  const constraints = { chromeMediaSource: 'desktop', chromeMediaSourceId: source.streamId };
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { mandatory: { ...constraints, maxWidth: profile.width, maxHeight: profile.height, maxFrameRate: profile.fps } },
    audio: source.audio ? { mandatory: { ...constraints } } : false,
  });
  const video = stream.getVideoTracks()[0];
  if (!video || video.readyState !== 'live') { release(stream); throw new Error('A fonte não disponibilizou vídeo.'); }
  video.contentHint = 'detail';
  return stream;
}
function monitor(session, stream) {
  for (const track of stream.getTracks()) track.addEventListener('ended', () => {
    if (current !== session || session.capture !== stream) return;
    if (track.kind === 'video') {
      if (busy && phase === 'switching') return;
      void finish(session, 'Compartilhamento encerrado pelo navegador.');
    } else message = 'O áudio da fonte foi encerrado. Você pode trocar de fonte.';
  }, { once: true });
}
async function finish(session, reason, next = 'idle') {
  if (!session || current !== session) return;
  current = undefined;
  publish('stopping', 'Encerrando transmissão…');
  clearInterval(session.heartbeat);
  release(session.capture);
  for (const id of session.peers.keys()) removePeer(session, id);
  try {
    if (session.room) {
      await session.signal?.send({ from: 'host', to: '*', type: 'end' }).catch(() => {});
      await roomRequest(session.client, 'flux_end', { room_id: session.room });
    }
  } catch { reason += ' A sala expirará automaticamente.'; }
  finally {
    await session.signal?.close().catch(() => {});
    publish(next, reason);
  }
}
async function start(source, prefs) {
  if (current) throw new Error('Já existe uma transmissão.');
  const session = { peers: new Map(), prefs, profile: profileFor(prefs) };
  current = session;
  publish('starting', 'Conectando à sala privada…');
  try {
    const url = new URL(import.meta.env.VITE_VIEWER_URL || location.origin);
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost','127.0.0.1'].includes(url.hostname))) throw new Error('Configure VITE_VIEWER_URL no .env.');
    session.capture = await acquire(source, session.profile);
    session.stream = new MediaStream(session.capture.getTracks());
    // During initialization check the track after every network step before exposing the room.
    session.client = await connectBackend();
    const room = await roomRequest(session.client, 'flux_create');
    session.room = room.id;
    if (session.capture.getVideoTracks()[0].readyState !== 'live') throw new Error('A captura foi encerrada.');
    session.signal = signaling(session.client, room.id, m => handleSignal(session, m), ready => {
      if (current === session && session.link && phase !== 'switching') publish(ready ? 'live' : 'reconnecting', ready ? audioMessage(session) : 'Reconectando à sala…');
    }, 'host');
    await session.signal.joined;
    if (session.capture.getVideoTracks()[0].readyState !== 'live') throw new Error('A captura foi encerrada.');
    monitor(session, session.capture);
    let lastRenewal = Date.now(), renewing = false;
    session.heartbeat = setInterval(async () => {
      if (renewing || current !== session) return;
      renewing = true;
      try {
        const alive = await roomRequest(session.client, 'flux_renew', { room_id: room.id });
        if (!alive) void finish(session, 'A sala expirou.');
        else lastRenewal = Date.now();
      } catch {
        if (Date.now() - lastRenewal >= 90_000) void finish(session, 'A conexão com o servidor foi perdida.', 'error');
      } finally { renewing = false; }
    }, 20_000);
    url.hash = room.invite;
    session.link = url.href;
    session.startedAt = Date.now();
    publish('live', audioMessage(session));
    return { ok: true, message };
  } catch (error) {
    await finish(session, error.message, 'error');
    return { ok: false, message };
  }
}
function audioMessage(session) {
  return session.stream.getAudioTracks().some(t => t.readyState === 'live') ? 'Transmitindo vídeo e áudio da fonte.' : session.prefs.audio ? 'Vídeo ativo, mas a fonte não forneceu áudio. Selecione uma aba e marque compartilhar áudio.' : 'Transmitindo vídeo sem áudio.';
}
async function switchSource(source, prefs) {
  const session = current;
  if (!session?.link) throw new Error('Nenhuma transmissão ativa.');
  publish('switching', 'Alterando fonte…');
  let next;
  try {
    // Keep the original capture alive until the new one succeeds.
    next = await acquire(source, session.profile);
    if (current !== session) throw new Error('A sala foi encerrada.');
    const old = session.capture;
    const video = next.getVideoTracks()[0], audio = next.getAudioTracks()[0] || null;
    // Preserve the MediaStream ID used in existing SDP offers.
    for (const track of session.stream.getTracks()) session.stream.removeTrack(track);
    for (const track of next.getTracks()) session.stream.addTrack(track);
    session.capture = next;
    session.prefs = { ...session.prefs, audio: prefs.audio };
    monitor(session, next);
    await Promise.all([...session.peers.entries()].map(async ([id, peer]) => {
      try {
        await Promise.all([peer.video.replaceTrack(video), peer.audio.replaceTrack(audio)]);
        await setVideoLimits(peer.video, session.profile);
      } catch {
        // The viewer's connection retry will attach the new tracks to the same room.
        removePeer(session, id, peer);
      }
    }));
    release(old);
    if (current !== session) return { ok: false, message: 'A sala foi encerrada.' };
    if (video.readyState !== 'live') { await finish(session, 'A nova fonte foi encerrada.'); return { ok: false, message }; }
    publish(session.signal.ready ? 'live' : 'reconnecting', audioMessage(session));
    return { ok: true, message: 'Fonte alterada. ' + message };
  } catch (error) {
    if (next && session.capture !== next) release(next);
    if (current === session) {
      if (session.capture?.getVideoTracks()[0]?.readyState !== 'live') await finish(session, 'A fonte anterior foi encerrada.', 'error');
      else publish(session.signal.ready ? 'live' : 'reconnecting', 'Não foi possível alterar a fonte: ' + error.message);
    }
    return { ok: false, message };
  }
}
chrome.runtime.onMessage.addListener((request, sender, respond) => {
  if (sender.id !== chrome.runtime.id || request?.target !== 'engine') return;
  // Only extension service worker commands are accepted.
  if (sender.url && sender.url !== chrome.runtime.getURL('background.js')) return;
  if (request.action === 'status') { respond(snapshot()); return; }
  if (busy) { respond({ ok: false, message: 'Operação em andamento.' }); return; }
  let task;
  if (request.action === 'start') task = () => start(request.source, request.prefs);
  else if (request.action === 'switch') task = () => switchSource(request.source, request.prefs);
  else if (request.action === 'stop') task = async () => { await finish(current, 'Transmissão encerrada.'); return { ok: true, message }; };
  if (!task) return;
  busy = true;
  Promise.resolve().then(task).then(respond, error => respond({ ok: false, message: error.message })).finally(() => { busy = false; });
  return true;
});
window.addEventListener('pagehide', () => release(current?.capture));
