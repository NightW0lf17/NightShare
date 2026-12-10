import { connectBackend, roomRequest, signaling } from './backend.js';
import { createPeer } from './peer.js';
import { loadTurnServers } from './turn.js';
import { availableQualities, encodingLimits, normalizePreferences, profileFor, viewerPreference } from './profiles.js';
import { adapt, readStats } from './stream-stats.js';

const maxViewers = 4;
const connectedPeers = session => [...session.peers.values()].filter(peer => peer.connection.connectionState === 'connected');
let current;
let phase = 'idle';
let message = 'Pronto para compartilhar.';
let busy = false;
function publish(next, text) {
  phase = next;
  message = text;
  chrome.runtime.sendMessage({ target: 'worker', action: 'state', phase }).catch(() => {});
}
function snapshot(includeStats = true) {
  const session = current;
  const tracks = session?.stream?.getTracks() || [];
  const video = tracks.find(t => t.kind === 'video' && t.readyState === 'live');
  const actual = video?.getSettings() || {};
  return {
    phase, message, busy, link: session?.link || '', startedAt: session?.startedAt || 0,
    viewers: session ? connectedPeers(session).length : 0,
    audio: tracks.some(t => t.kind === 'audio' && t.readyState === 'live'),
    source: video?.label || '', width: actual.width || 0, height: actual.height || 0, fps: actual.frameRate || 0,
    prefs: session?.prefs,
    settings: session?.settings,
    chat: session?.chat,
    participants: session ? [...session.peers.entries()].filter(([, peer]) => peer.connectedAt).map(([ticket, peer]) => ({
      ticket, number: peer.number, since: peer.connectedAt, state: peer.connection.connectionState,
      quality: peer.preference?.quality ?? 'auto', width: peer.metrics?.width, height: peer.metrics?.height,
    })) : [],
    stats: session && includeStats ? {
      upload: session.upload,
      peers: [...session.peers.values()].filter(p => p.connection.connectionState === 'connected')
        .map(p => ({ number: p.number, ...p.metrics, limitsUnavailable: !!p.limitsUnavailable })),
    } : null,
  };
}
function removePeer(session, id, peer = session.peers.get(id)) {
  if (!peer || session.peers.get(id) !== peer) return;
  session.peers.delete(id);
  clearTimeout(peer.timeout);
  clearTimeout(peer.qualityTimer);
  peer.connection.onconnectionstatechange = null;
  peer.close();
  publishAudience(session);
}
function qualitiesFor(session) {
  return availableQualities(session.profile, session.stream.getVideoTracks()[0]?.getSettings() || {});
}
function sendViewerState(session, peer, error) {
  if (current !== session || peer.channel?.readyState !== 'open' || peer.channel.bufferedAmount > 4096) return;
  const qualities = qualitiesFor(session);
  const payload = JSON.stringify({
    type: 'state', viewers: connectedPeers(session).length, qualities,
    chat: session.settings.chat,
    selected: peer.preference?.quality ?? 'auto',
    limitation: ['bandwidth', 'cpu'].includes(peer.metrics?.limitation) ? peer.metrics.limitation
      : peer.adaptation.level > 0 ? 'adaptive' : null,
    ...(error && { error }),
  });
  if (!error && payload === peer.sentState) return;
  try {
    peer.channel.send(payload);
    peer.sentState = error ? undefined : payload;
  } catch { /* The channel can close between checking and sending. */ }
}
function publishAudience(session) {
  for (const peer of connectedPeers(session)) sendViewerState(session, peer);
}
function limitsFor(session, peer) {
  return encodingLimits(session.profile, peer.video?.track?.getSettings() ||
    session.stream.getVideoTracks()[0]?.getSettings() || {}, peer.preference, peer.adaptation.level);
}
async function setVideoLimits(session, peer) {
  if (peer.preference && !qualitiesFor(session).includes(peer.preference.quality)) peer.preference = null;
  const limits = limitsFor(session, peer);
  const signature = JSON.stringify([limits, session.profile.optimization.degradation]);
  if (signature === peer.appliedLimits) return;
  const params = peer.video.getParameters();
  if (!params.encodings?.length) {
    peer.limitsUnavailable = true;
    return;
  }
  Object.assign(params.encodings[0], limits);
  params.degradationPreference = session.profile.optimization.degradation;
  try {
    await peer.video.setParameters(params);
    peer.appliedLimits = signature;
    peer.limitsUnavailable = false;
  } catch {
    peer.limitsUnavailable = true;
  }
}
async function samplePeers(session) {
  if (current !== session || session.sampling) return;
  session.sampling = true;
  try {
    await Promise.all([...session.peers.values()].map(async peer => {
      if (peer.connection.connectionState !== 'connected') return;
      const report = await peer.connection.getStats().catch(() => null);
      if (!report || current !== session || peer.connection.connectionState !== 'connected') return;
      const sample = readStats(report, peer.previous, peer.upload);
      peer.previous = sample.previous;
      peer.metrics = sample.metrics;
      if (sample.uploadDelta !== null) session.upload = (session.upload ?? 0) + sample.uploadDelta;
      await peer.enqueue(async () => {
        adapt(peer.adaptation, sample.metrics, limitsFor(session, peer));
        await setVideoLimits(session, peer);
      });
      sendViewerState(session, peer);
    }));
  } finally {
    session.sampling = false;
  }
}
function acceptViewerQuality(session, peer) {
  // A dedicated channel binds preferences to the actual peer, rather than trusting broadcast IDs.
  const channel = peer.channel = peer.connection.createDataChannel('nightshare-quality-v1');
  channel.onopen = () => sendViewerState(session, peer);
  let lastRequest = -Infinity;
  let pending;
  let applying = false;

  async function applyRequest(request) {
    if (current !== session || channel.readyState !== 'open') return;
    const preference = viewerPreference(request, session.profile.fps);
    if (preference === undefined || (preference && !qualitiesFor(session).includes(preference.quality))) {
      return sendViewerState(session, peer, 'unavailable');
    }
    const previous = peer.preference;
    peer.preference = preference;
    await setVideoLimits(session, peer);
    if (peer.limitsUnavailable) {
      peer.preference = previous;
      return sendViewerState(session, peer, 'unsupported');
    }
    peer.sentState = undefined;
    sendViewerState(session, peer);
  }
  function schedule() {
    if (!pending || applying || peer.qualityTimer || channel.readyState !== 'open') return;
    peer.qualityTimer = setTimeout(async () => {
      peer.qualityTimer = undefined;
      const request = pending;
      pending = undefined;
      applying = true;
      lastRequest = performance.now();
      try { await peer.enqueue(() => applyRequest(request)); }
      finally { applying = false; schedule(); }
    }, Math.max(0, 250 - (performance.now() - lastRequest)));
  }
  channel.onmessage = ({ data }) => {
    if (current !== session || typeof data !== 'string' || data.length > 6200) return;
    let request;
    try { request = JSON.parse(data); } catch { return; }
    if (!request || typeof request !== 'object') return;
    if (request.type === 'chat') {
      relayChat(session, request.text, peer);
      return;
    }
    if (data.length > 256) return;
    pending = request;
    schedule();
  };
}
function prioritizeOpus(transceiver) {
  const codecs = RTCRtpReceiver.getCapabilities?.('audio')?.codecs;
  const opus = codecs?.filter(codec => codec.mimeType.toLowerCase() === 'audio/opus');
  if (!opus?.length) return;
  try {
    transceiver.setCodecPreferences([...opus, ...codecs.filter(codec => !opus.includes(codec))]);
  } catch { /* Retain the browser's default codec negotiation. */ }
}
function handleSignal(session, incoming) {
  if (current !== session || !incoming || incoming.to !== 'host') return;
  if (incoming.type === 'revoked' && incoming.from === 'server') {
    removePeer(session, incoming.ticket);
    return;
  }
  const { from, type, data, epoch } = incoming;
  if (typeof from !== 'string' || !/^[a-f0-9-]{36}$/.test(from)) return;
  let peer = session.peers.get(from);
  if (type === 'hello') {
    if (peer?.epoch === epoch && peer) return;
    if (peer) removePeer(session, from, peer);
    const send = (kind, payload) => session.signal.send({ from: 'host', to: from, type: kind, data: payload, epoch });
    if (session.peers.size >= maxViewers) { send('full').catch(() => {}); return; }
    peer = createPeer(send, () => removePeer(session, from, peer), session.iceServers);
    peer.epoch = epoch;
    peer.number = incoming.viewer || ++session.lastPeer;
    peer.adaptation = { level: 0, bad: 0, good: 0 };
    peer.upload = new Map();
    session.peers.set(from, peer);
    const pc = peer.connection;
    peer.timeout = setTimeout(() => removePeer(session, from, peer), 40_000);
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') {
        clearTimeout(peer.timeout);
        peer.connectedAt ??= Date.now();
      }
      if (pc.connectionState === 'disconnected') {
        peer.sentState = undefined;
        clearTimeout(peer.timeout);
        peer.timeout = setTimeout(() => removePeer(session, from, peer), 30_000);
      }
      if (['failed','closed'].includes(pc.connectionState)) removePeer(session, from, peer);
      else publishAudience(session);
    };
    // Allocate both senders, even when the source has no audio. Switching uses replaceTrack, not a new room.
    peer.enqueue(async () => {
      peer.video = pc.addTransceiver(session.stream.getVideoTracks()[0], {
        direction: 'sendonly', streams: [session.stream], sendEncodings: [limitsFor(session, peer)],
      }).sender;
      const audioTransceiver = pc.addTransceiver(session.stream.getAudioTracks()[0] || 'audio', {
        direction: 'sendonly', streams: [session.stream],
      });
      peer.audio = audioTransceiver.sender;
      prioritizeOpus(audioTransceiver);
      acceptViewerQuality(session, peer);
      await pc.setLocalDescription(await pc.createOffer());
      await setVideoLimits(session, peer);
      await peer.sendDescription('offer', pc.localDescription.toJSON());
    });
  }
  if (!peer || peer.epoch !== epoch) return;
  if (type === 'answer' && data?.type === 'answer') peer.enqueue(async () => {
    await peer.remote(data);
    peer.appliedLimits = undefined;
    await setVideoLimits(session, peer);
  });
  if (type === 'ice' && data) peer.enqueue(() => peer.ice(data));
  if (type === 'leave') removePeer(session, from);
}
function release(stream) { stream?.getTracks().forEach(track => track.stop()); }
async function acquire(prefs, profile) {
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: { width: { max: profile.width }, height: { max: profile.height }, frameRate: { max: profile.fps } },
    audio: prefs.audio ? { channelCount: { ideal: 2 }, suppressLocalAudioPlayback: false } : false,
    systemAudio: prefs.audio ? 'include' : 'exclude',
  });
  const video = stream.getVideoTracks()[0];
  if (!video || video.readyState !== 'live') { release(stream); throw new Error('A fonte não disponibilizou vídeo.'); }
  video.contentHint = profile.optimization.hint;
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
  clearInterval(session.statsTimer);
  release(session.capture);
  release(session.retiringCapture);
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
async function start(prefs) {
  if (current) throw new Error('Já existe uma transmissão.');
  const session = { peers: new Map(), prefs, profile: profileFor(prefs), lastPeer: 0, upload: null,
    settings: { limit: 4, locked: false, chat: false, protected: false }, settingsRevision: 0, chat: [], chatSequence: 0 };
  current = session;
  publish('selecting', 'Escolha o que deseja compartilhar.');
  try {
    const url = new URL(import.meta.env.VITE_VIEWER_URL || location.origin);
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost','127.0.0.1'].includes(url.hostname))) throw new Error('Configure VITE_VIEWER_URL no .env.');
    session.capture = await acquire(prefs, session.profile);
    publish('starting', 'Conectando à sala privada…');
    session.stream = new MediaStream(session.capture.getTracks());
    // During initialization check the track after every network step before exposing the room.
    session.client = await connectBackend();
    const room = await roomRequest(session.client, 'flux_create');
    session.room = room.id;
    session.iceServers = await loadTurnServers(session.client, room.id, 'host');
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
        const peersBefore = [...session.peers];
        const settingsRevision = session.settingsRevision;
        const state = await roomRequest(session.client, 'flux_manage', { room_id: room.id, operation: 'heartbeat' });
        if (current !== session) return;
        if (state?.status !== 'ok') void finish(session, 'A sala expirou.');
        else {
          lastRenewal = Date.now();
          for (const [ticket, peer] of peersBefore) {
            if (!state.active?.includes(ticket)) removePeer(session, ticket, peer);
          }
          if (!session.managing && session.settingsRevision === settingsRevision) applyRoomSettings(session, state);
        }
      } catch {
        if (Date.now() - lastRenewal >= 90_000) void finish(session, 'A conexão com o servidor foi perdida.', 'error');
      } finally { renewing = false; }
    }, 20_000);
    url.hash = room.invite;
    session.link = url.href;
    session.startedAt = Date.now();
    session.statsTimer = setInterval(() => { void samplePeers(session).catch(() => {}); }, 3000);
    publish('live', audioMessage(session));
    return { ok: true, message };
  } catch (error) {
    await finish(session, captureError(error), error?.name === 'NotAllowedError' ? 'idle' : 'error');
    return { ok: false, message };
  }
}
function audioMessage(session) {
  return session.stream.getAudioTracks().some(t => t.readyState === 'live') ? 'Transmitindo vídeo e áudio da fonte.' : session.prefs.audio ? 'Vídeo ativo, mas a fonte não forneceu áudio. Selecione uma aba e marque compartilhar áudio.' : 'Transmitindo vídeo sem áudio.';
}
function captureError(error) {
  if (error?.name === 'NotAllowedError') return 'Seleção cancelada ou bloqueada pelo navegador.';
  if (error?.name === 'InvalidStateError') return 'Abra o popup e clique novamente para selecionar uma fonte.';
  if (['NotReadableError', 'NotFoundError', 'AbortError'].includes(error?.name)) {
    return 'Não foi possível capturar a fonte. Escolha outra aba, janela ou tela.';
  }
  return 'Não foi possível iniciar ou alterar a transmissão. Confira a fonte e a conexão.';
}
async function switchSource(prefs) {
  const session = current;
  if (!session?.link) throw new Error('Nenhuma transmissão ativa.');
  publish('switching', 'Alterando fonte…');
  let next;
  try {
    // Keep the original capture alive until the new one succeeds.
    next = await acquire(prefs, session.profile);
    if (current !== session) throw new Error('A sala foi encerrada.');
    session.retiringCapture = session.capture;
    const video = next.getVideoTracks()[0], audio = next.getAudioTracks()[0] || null;
    // Preserve the MediaStream ID used in existing SDP offers.
    for (const track of session.stream.getTracks()) session.stream.removeTrack(track);
    for (const track of next.getTracks()) session.stream.addTrack(track);
    session.capture = next;
    session.prefs = { ...session.prefs, audio: prefs.audio };
    monitor(session, next);
    await Promise.all([...session.peers.values()].map(peer => peer.enqueue(async () => {
      // An incompatible source falls back to the existing viewer retry in the same room.
      await Promise.all([peer.video.replaceTrack(video), peer.audio.replaceTrack(audio)]);
      await setVideoLimits(session, peer);
    })));
    publishAudience(session);
    if (current !== session) return { ok: false, message: 'A sala foi encerrada.' };
    if (video.readyState !== 'live') { await finish(session, 'A nova fonte foi encerrada.'); return { ok: false, message }; }
    publish(session.signal.ready ? 'live' : 'reconnecting', audioMessage(session));
    return { ok: true, message: 'Fonte alterada. ' + message };
  } catch (error) {
    if (next && session.capture !== next) release(next);
    if (current === session) {
      if (session.capture?.getVideoTracks()[0]?.readyState !== 'live') await finish(session, 'A fonte anterior foi encerrada.', 'error');
      else publish(session.signal.ready ? 'live' : 'reconnecting', captureError(error));
    }
    return { ok: false, message };
  } finally {
    release(session.retiringCapture);
    session.retiringCapture = undefined;
  }
}
async function updateQuality(prefs) {
  const session = current;
  if (!session?.link) throw new Error('Nenhuma transmissão ativa.');
  session.prefs = { ...prefs, audio: session.prefs.audio };
  session.profile = profileFor(session.prefs);
  const track = session.stream.getVideoTracks()[0];
  track.contentHint = session.profile.optimization.hint;
  // Bound the actual capture, not just each encoder, to avoid unnecessary GPU work.
  await track.applyConstraints({ width: { max: session.profile.width }, height: { max: session.profile.height }, frameRate: { max: session.profile.fps } }).catch(() => {});
  const peers = [...session.peers.values()];
  await Promise.all(peers.map(peer => peer.enqueue(() => setVideoLimits(session, peer))));
  publishAudience(session);
  if (current !== session) return { ok: false, message: 'A sala foi encerrada.' };
  const partial = peers.some(peer => peer.limitsUnavailable);
  return { ok: !partial, message: partial ? 'Algumas conexões não aceitaram os novos limites de vídeo.' : 'Qualidade atualizada.' };
}
function relayChat(session, text, peer) {
  if (current !== session || !session.settings.chat || typeof text !== 'string' || text.length > 1000) return false;
  const clean = text.trim();
  if (!clean || [...clean].length > 500 || (peer && peer.connection.connectionState !== 'connected')) return false;
  const sender = peer ?? session;
  const now = performance.now();
  if (sender.chatAt !== undefined && now - sender.chatAt < 1000) return false;
  sender.chatAt = now;
  const entry = { type: 'chat', id: ++session.chatSequence, text: clean, number: peer?.number ?? null, at: Date.now() };
  session.chat.push(entry);
  if (session.chat.length > 60) session.chat.shift();
  const payload = JSON.stringify(entry);
  for (const viewer of connectedPeers(session)) {
    if (viewer.channel?.readyState === 'open' && viewer.channel.bufferedAmount < 16384) {
      try { viewer.channel.send(payload); } catch { /* The channel was closed. */ }
    }
  }
  return true;
}
async function manageRoom(operation, options) {
  const session = current;
  if (!session?.link) throw new Error('Nenhuma transmissão ativa.');
  session.managing = true;
  let result;
  try {
    result = await roomRequest(session.client, 'flux_manage', { room_id: session.room, operation, options });
    session.settingsRevision++;
  } finally { session.managing = false; }
  if (current !== session || result?.status !== 'ok') throw new Error('Não foi possível atualizar a sala.');
  if (operation === 'kick') removePeer(session, options.ticket);
  if (operation === 'kick_all') {
    for (const id of session.peers.keys()) removePeer(session, id);
  }
  applyRoomSettings(session, result);
  return { ok: true, message: 'Sala atualizada.' };
}
function applyRoomSettings(session, result) {
  const { status, active, invite, ...settings } = result;
  const url = new URL(session.link);
  url.hash = invite;
  session.link = url.href;
  session.settings = settings;
  if (!settings.chat) session.chat.length = 0;
  publishAudience(session);
}
chrome.runtime.onMessage.addListener((request, sender, respond) => {
  if (sender.id !== chrome.runtime.id || request?.target !== 'engine') return;
  const capture = request.action === 'start' || request.action === 'switch';
  const allowedUrl = chrome.runtime.getURL(capture ? 'popup.html' : 'background.js');
  if (sender.url !== allowedUrl) return;
  if (request.action === 'status') { respond(snapshot(request.includeStats !== false)); return; }
  if (request.action === 'chat') {
    const ok = !!current && relayChat(current, request.text);
    respond({ ok, ...(ok ? {} : { message: 'Chat indisponível ou envio muito rápido.' }) });
    return;
  }
  if (busy || phase === 'stopping') { respond({ ok: false, message: 'Operação em andamento.' }); return; }
  let task;
  if (request.action === 'start') task = () => start(normalizePreferences(request.prefs));
  else if (request.action === 'switch') task = () => switchSource(normalizePreferences(request.prefs));
  else if (request.action === 'quality') task = () => updateQuality(request.prefs);
  else if (request.action === 'manage') task = () => manageRoom(request.operation, request.options);
  else if (request.action === 'stop') task = async () => { await finish(current, 'Transmissão encerrada.'); return { ok: true, message }; };
  if (!task) return;
  busy = true;
  Promise.resolve().then(task).then(
    result => { busy = false; respond(result); },
    () => { busy = false; respond({ ok: false, message: 'Não foi possível concluir a operação.' }); },
  );
  return true;
});
window.addEventListener('pagehide', () => {
  release(current?.capture);
  release(current?.retiringCapture);
});
