import './style.css';
import { connectBackend, roomRequest, signaling } from './backend.js';
import { createPeer } from './peer.js';

const get = (id) => document.getElementById(id);
const { video, state, status, start, quality, fps, bitrate, audio, live, invite, copy, stop, audience, placeholder, estimate, captureInfo, settings } =
  Object.fromEntries(['video', 'state', 'status', 'start', 'quality', 'fps', 'bitrate', 'audio', 'live', 'invite', 'copy', 'stop', 'audience', 'placeholder', 'estimate', 'captureInfo', 'settings'].map(id => [id, get(id)]));
const profiles = {
  480: { width: 854, height: 480, mbps: 1.5 },
  720: { width: 1280, height: 720, mbps: 3 },
  1080: { width: 1920, height: 1080, mbps: 5 },
  1440: { width: 2560, height: 1440, mbps: 10 },
  2160: { width: 3840, height: 2160, mbps: 20 },
};
const preferenceKey = 'nightshare.preferences.v1';
function selectedProfile() {
  const base = profiles[quality.value];
  const frameRate = Number(fps.value);
  const automatic = base.mbps * (frameRate === 60 ? 1.6 : 1);
  return { width: base.width, height: base.height, fps: frameRate,
    bitrate: Math.round((bitrate.value === 'auto' ? automatic : Number(bitrate.value)) * 1_000_000) };
}
function updateEstimate() {
  const mbps = selectedProfile().bitrate / 1_000_000;
  estimate.textContent = 'Até ' + mbps.toLocaleString('pt-BR') + ' Mbps de vídeo por espectador. O consumo real pode variar.';
}
try {
  const saved = JSON.parse(localStorage.getItem(preferenceKey) || '{}');
  for (const control of [quality, fps, bitrate]) {
    if ([...control.options].some(option => option.value === saved[control.id])) control.value = saved[control.id];
  }
  if (typeof saved.audio === 'boolean') audio.checked = saved.audio;
} catch { /* Keep defaults if stored preferences are unavailable. */ }
for (const control of [quality, fps, bitrate, audio]) {
  control.addEventListener('change', () => {
    try {
      localStorage.setItem(preferenceKey, JSON.stringify({ quality: quality.value, fps: fps.value, bitrate: bitrate.value, audio: audio.checked }));
    } catch { /* Controls remain usable without storage. */ }
    updateEstimate();
  });
}
updateEstimate();
function lockSettings(locked) {
  for (const control of [quality, fps, bitrate, audio]) control.disabled = locked;
}
const maxViewers = 4;
let current;

function renderAudience(session) {
  const count = [...session.peers.values()].filter(({ connection }) => connection.connectionState === 'connected').length;
  audience.textContent = count === 1 ? '1 espectador conectado' : count + ' espectadores conectados';
}

function removePeer(session, id, peer = session.peers.get(id)) {
  if (!peer || session.peers.get(id) !== peer) return;
  clearTimeout(peer.timeout);
  peer.close();
  session.peers.delete(id);
  renderAudience(session);
}

function handleSignal(session, message) {
  if (current !== session || !message || message.to !== 'host') return;
  const { from, type, data } = message;
  if (typeof from !== 'string' || !/^[a-f0-9-]{36}$/.test(from)) return;
  let peer = session.peers.get(from);
  if (type === 'hello') {
    if (peer) return;
    const send = (kind, payload) => session.signal.send({ from: 'host', to: from, type: kind, data: payload });
    if (session.peers.size >= maxViewers) {
      send('full').catch(() => {});
      return;
    }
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
      if (['failed', 'closed'].includes(pc.connectionState)) removePeer(session, from, peer);
      renderAudience(session);
    };
    peer.enqueue(async () => {
      for (const track of session.stream.getTracks()) {
        const sender = pc.addTrack(track, session.stream);
        if (track.kind === 'video') {
          const params = sender.getParameters();
          if (params.encodings.length) {
            params.encodings[0].maxBitrate = session.profile.bitrate;
            params.encodings[0].maxFramerate = session.profile.fps;
            params.degradationPreference = 'maintain-resolution';
            await sender.setParameters(params).catch(() => {});
          }
        }
      }
      await pc.setLocalDescription(await pc.createOffer());
      await send('offer', pc.localDescription.toJSON());
    });
  }
  if (!peer) return;
  if (type === 'answer' && data?.type === 'answer') peer.enqueue(() => peer.remote(data));
  if (type === 'ice' && data) peer.enqueue(() => peer.ice(data));
  if (type === 'leave') removePeer(session, from);
}

async function finish(session, message) {
  if (!session || current !== session) return;
  current = undefined;
  start.disabled = true;
  state.textContent = 'Pronto';
  status.textContent = message;
  live.hidden = true;
  invite.value = '';
  video.hidden = true;
  video.srcObject = null;
  placeholder.hidden = false;
  clearInterval(session.heartbeat);
  for (const id of session.peers.keys()) removePeer(session, id);
  session.stream?.getTracks().forEach(track => track.stop());
  try {
    if (session.room) {
      await session.signal?.send({ from: 'host', to: '*', type: 'end' }).catch(() => {});
      await roomRequest(session.client, 'flux_end', { room_id: session.room });
    }
  } catch {
    status.textContent = message + ' A sala expira automaticamente se o encerramento não chegar ao servidor.';
  } finally {
    await session.signal?.close().catch(() => {});
    start.disabled = false;
    lockSettings(false);
    start.hidden = false;
  }
}

start.onclick = async () => {
  if (current) return;
  const session = { peers: new Map(), profile: selectedProfile() };
  current = session;
  start.disabled = true;
  lockSettings(true);
  status.textContent = 'Selecione o que deseja compartilhar.';
  try {
    const url = new URL(import.meta.env.VITE_VIEWER_URL || location.origin);
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))) {
      throw new Error('Configure VITE_VIEWER_URL com o endereço HTTPS da página de espectadores.');
    }
    const { width, height, fps } = session.profile;
    session.stream = await navigator.mediaDevices.getDisplayMedia({
      video: { width: { ideal: width, max: width }, height: { ideal: height, max: height }, frameRate: { ideal: fps, max: fps } },
      audio: audio.checked,
      systemAudio: audio.checked ? 'include' : 'exclude',
      selfBrowserSurface: 'exclude',
    });
    const [track] = session.stream.getVideoTracks();
    track.contentHint = 'detail';
    track.addEventListener('ended', () => {
      if (session.room && current === session) void finish(session, 'Compartilhamento encerrado.');
    }, { once: true });
    status.textContent = 'Criando sala privada…';
    session.client = await connectBackend();
    const room = await roomRequest(session.client, 'flux_create');
    session.room = room.id;
    if (track.readyState === 'ended') return await finish(session, 'Compartilhamento encerrado.');
    session.signal = signaling(session.client, room.id, message => handleSignal(session, message), ready => {
      if (current === session && !live.hidden) {
        state.textContent = ready ? 'Ao vivo' : 'Reconectando';
      }
    }, 'host');
    await session.signal.joined;
    if (current !== session) return;
    let lastRenewal = Date.now();
    let renewing = false;
    session.heartbeat = setInterval(async () => {
      if (renewing) return;
      renewing = true;
      try {
        const alive = await roomRequest(session.client, 'flux_renew', { room_id: room.id });
        if (!alive) void finish(session, 'A sala expirou.');
        else lastRenewal = Date.now();
      } catch {
        if (Date.now() - lastRenewal >= 90_000) void finish(session, 'A conexão com o servidor foi perdida.');
      } finally {
        renewing = false;
      }
    }, 20_000);
    url.hash = room.invite;
    invite.value = url.href;
    video.srcObject = session.stream;
    video.hidden = false;
    placeholder.hidden = true;
    state.textContent = 'Ao vivo';
    status.textContent = session.stream.getAudioTracks().length ? 'Transmitindo vídeo e áudio.' : 'Transmitindo vídeo.';
    start.hidden = true;
    live.hidden = false;
    const actual = track.getSettings();
    captureInfo.textContent = 'Captura local: ' + (actual.width && actual.height ? actual.width + ' × ' + actual.height : 'resolução indisponível') + (actual.frameRate ? ' · até ' + Math.round(actual.frameRate) + ' FPS' : '') + '. A qualidade recebida pode ser menor.';
    renderAudience(session);
  } catch (error) {
    await finish(session, error.name === 'NotAllowedError' ? 'Seleção cancelada ou captura negada pelo navegador.' : error.message);
  }
};

copy.onclick = async () => {
  try {
    await navigator.clipboard.writeText(invite.value);
    status.textContent = 'Link copiado.';
  } catch {
    invite.select();
    status.textContent = 'Pressione Ctrl+C para copiar o link selecionado.';
  }
};
stop.onclick = () => finish(current, 'Transmissão encerrada.');
window.addEventListener('pagehide', () => {
  current?.stream?.getTracks().forEach(track => track.stop());
});

if (globalThis.chrome?.runtime?.id) {
  chrome.runtime.sendMessage({ type: 'nightshare:register' }).catch(() => {});
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== chrome.runtime.id) return;
    if (message?.type === 'nightshare:host-ping' && sender.url === chrome.runtime.getURL('background.js')) {
      chrome.tabs.getCurrent().then(tab => respond({ ok: tab?.id === message.tabId }), () => respond({ ok: false }));
      return true;
    }
    if (sender.url !== chrome.runtime.getURL('popup.html')) return;
    if (message?.type === 'nightshare:status') {
      respond({ state: state.textContent, active: !!current && !live.hidden, busy: !!current, link: current && !live.hidden ? invite.value : '' });
    } else if (message?.type === 'nightshare:stop' && current && !live.hidden) {
      finish(current, 'Transmissão encerrada.').then(() => respond({ ok: true }), () => respond({ ok: false }));
      return true;
    }
  });
}
