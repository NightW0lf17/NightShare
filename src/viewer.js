import './design.css';
import './icons.js';
import './viewer.css';
import './live-player.css';
import './room.css';
import { createPeer } from './peer.js';
import { loadTurnServers } from './turn.js';
import { preferStereo } from './opus.js';
import { profiles } from './profiles.js';
import { readReceiveStats } from './stream-stats.js';
import { createPlayer } from './live-player.js';
import { notification } from './notification.js';
import { createChat } from './chat.js';

const get = id => document.getElementById(id);
const video = get('video');
const stage = get('player');
const toast = notification(get('copyStatus'));
const qualityControls = [get('quality'), get('playerQuality')];
const panel = get('panel');
const toggle = get('togglePanel');
const systemTheme = matchMedia('(prefers-color-scheme: dark)');
const smallScreen = matchMedia('(max-width: 680px)');
const labels = {
  invite: ['Convite privado', 'Entre para assistir à transmissão do NightShare.'],
  connecting: ['Conectando', 'Estamos abrindo sua sessão na sala privada.'],
  waiting: ['Aguardando o anfitrião', 'A transmissão aparecerá assim que a conexão estiver pronta.'],
  live: ['Ao vivo', 'Você está conectado à transmissão.'],
  reconnecting: ['Reconectando', 'A conexão foi interrompida. Estamos tentando restabelecê-la.'],
  ended: ['Transmissão encerrada', 'O anfitrião encerrou esta transmissão.'],
  full: ['Sala lotada', 'O limite de espectadores foi atingido. Tente novamente em instantes.'],
  password: ['Sala protegida', 'Informe a senha fornecida pelo anfitrião.'],
  wrong_password: ['Senha incorreta', 'Confira a senha e tente novamente.'],
  throttled: ['Muitas tentativas', 'Aguarde até um minuto antes de tentar novamente.'],
  locked: ['Sala bloqueada', 'O anfitrião bloqueou novas entradas nesta transmissão.'],
  rotated: ['Convite invalidado', 'Peça ao anfitrião o link atualizado.'],
  expired: ['Convite expirado', 'Este convite expirou ou a transmissão já terminou.'],
  kicked: ['Acesso removido', 'O anfitrião revogou seu acesso a esta sala.'],
  invalid: ['Link inválido', 'Abra o convite privado enviado pelo anfitrião.'],
  error: ['Falha de conexão', 'Não foi possível conectar à sala. Tente novamente.'],
};
const pendingStates = ['connecting', 'waiting', 'reconnecting'];
const healthNames = { excellent: 'Excelente', good: 'Boa', unstable: 'Instável', poor: 'Ruim' };
const limitations = {
  bandwidth: 'Qualidade reduzida por limitação de rede.',
  cpu: 'Qualidade reduzida pela capacidade de codificação do anfitrião.',
  adaptive: 'Qualidade reduzida temporariamente para manter a estabilidade.',
};
const qualityLabel = key => key === '2160' ? '2160p (4K)' : key + 'p';
let current;
let leaving = Promise.resolve();
const chat = createChat(get('viewerChat'), text => {
  if (!current?.chatEnabled || current.channel?.readyState !== 'open' || current.channel.bufferedAmount > 4096) throw new Error();
  current.channel.send(JSON.stringify({ type: 'chat', text }));
});
let expandedLayout = false;
const player = createPlayer(stage, video, {
  onLive: playing => { get('liveBadge').hidden = !playing; },
  onLayout: (cinema, fullscreen) => {
    document.body.toggleAttribute('data-cinema', cinema);
    expandedLayout = cinema || fullscreen;
    restorePanel();
  },
});

function stored(key, value) {
  try {
    if (value === undefined) return localStorage.getItem(key);
    localStorage.setItem(key, value);
  } catch { /* Preferences are optional when storage is blocked. */ }
}

const themeKey = 'nightshare.viewer.theme';
const savedTheme = stored(themeKey);
get('theme').value = ['dark', 'light', 'system'].includes(savedTheme) ? savedTheme : 'system';
function applyTheme() {
  const value = get('theme').value;
  document.documentElement.dataset.theme = value === 'system' ? (systemTheme.matches ? 'dark' : 'light') : value;
  document.querySelector('meta[name="theme-color"]').content = getComputedStyle(document.documentElement).getPropertyValue('--background').trim();
  get('themeIcon').setAttribute('href', value === 'dark' ? '#moon' : value === 'light' ? '#sun' : '#screen');
}
applyTheme();
systemTheme.addEventListener('change', applyTheme);
get('theme').onchange = () => {
  stored(themeKey, get('theme').value);
  applyTheme();
};
const panelKey = 'nightshare.viewer.panel';
let savedPanel = stored(panelKey);
function showPanel(open) {
  toggle.hidden = expandedLayout;
  open = open && !expandedLayout;
  panel.hidden = !open;
  const label = open ? 'Recolher configurações' : 'Abrir configurações';
  toggle.setAttribute('aria-expanded', String(open));
  toggle.setAttribute('aria-label', label);
  toggle.title = label;
}
function restorePanel() {
  showPanel(savedPanel === null || savedPanel === undefined ? !smallScreen.matches : savedPanel === 'open');
}
restorePanel();
smallScreen.addEventListener('change', restorePanel);
toggle.onclick = () => {
  const open = panel.hidden;
  savedPanel = open ? 'open' : 'closed';
  stored(panelKey, savedPanel);
  showPanel(open);
};

const invite = () => location.hash.slice(1);
const validInvite = () => /^[a-f0-9]{64}$/.test(invite());
function renderState(name, explanation) {
  const [title, text] = labels[name];
  const live = name === 'live';
  const pending = pendingStates.includes(name);
  const placeholder = get('placeholder');
  const focusInPlaceholder = placeholder.contains(document.activeElement);
  const shouldFocus = !live && stage.contains(document.activeElement);
  placeholder.hidden = live;
  placeholder.dataset.state = name;
  placeholder.setAttribute('aria-busy', String(pending));
  get('state').textContent = title;
  get('status').textContent = explanation ?? text;
  get('connectionState').textContent = title;
  get('announcement').textContent = title;
  video.hidden = !live;
  player.setConnected(live);
  const join = get('join');
  const requiresPassword = ['password', 'wrong_password', 'throttled'].includes(name);
  get('viewerPasswordField').hidden = !requiresPassword;
  join.hidden = live || pending || !validInvite() || ['rotated', 'expired', 'kicked'].includes(name);
  join.textContent = name === 'invite' || requiresPassword ? 'Entrar na transmissão' : 'Tentar novamente';
  get('cancel').hidden = !pending;
  get('leave').disabled = !current;
  get('copy').disabled = !validInvite();
  if (shouldFocus || requiresPassword) (requiresPassword ? get('viewerPassword') : pending ? get('cancel') : join.hidden ? get('state') : join).focus();
  if (live && focusInPlaceholder) stage.focus();
}

function renderCount(count) {
  const known = Number.isInteger(count) && count >= 0;
  get('audience').hidden = !known;
  get('headCount').textContent = known ? count : '';
  const label = count === 1 ? '1 espectador conectado' : count + ' espectadores conectados';
  get('audience').setAttribute('aria-label', known ? label : '');
  get('audience').title = known ? label : '';
  get('viewerCount').textContent = known ? label : '—';
}

const format = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 });
const measure = (value, unit, scale = 1) => Number.isFinite(value) ? format.format(value * scale) + unit : '—';
function renderMetrics(metrics = {}) {
  const width = metrics.width || video.videoWidth;
  const height = metrics.height || video.videoHeight;
  const size = width && height ? width + ' × ' + height : '—';
  const values = {
    resolution: size, frames: measure(metrics.fps, ' FPS'), receiveRate: measure(metrics.rate, ' Mbps', 1e-6),
    latency: measure(metrics.rtt, ' ms', 1000), loss: measure(metrics.loss, '%', 100), codec: metrics.codec ?? '—',
    health: healthNames[metrics.health] ?? 'Indisponível',
  };
  for (const [id, text] of Object.entries(values)) get(id).textContent = text;
  get('actualQuality').textContent = get('playerQualityActual').textContent = 'Recebida: ' + size;
  get('health').dataset.health = metrics.health ?? '';
  player.updateStats({ ...values, audioCodec: metrics.audioCodec, dropped: measure(metrics.dropped, '') });
}

function renderQuality(session) {
  const choices = session?.choices || [];
  const values = ['auto', ...choices];
  for (const control of qualityControls) {
    if ([...control.options].map(option => option.value).join(',') !== values.join(',')) {
      control.replaceChildren(...values.map(key => new Option(key === 'auto' ? 'Automática' : qualityLabel(key), key)));
    }
    control.value = session?.pendingQuality ?? session?.selected ?? 'auto';
    control.disabled = !choices.length || session?.channel?.readyState !== 'open' ||
      session.peer?.connection.connectionState !== 'connected' || !!session?.pendingQuality;
  }
  get('qualityNote').textContent = get('playerQualityNote').textContent = session?.pendingQuality ? 'Aplicando qualidade…'
    : session?.qualityError || session?.limitation || (session?.peer?.connection.connectionState === 'connected' && !session?.metadata
      ? 'O anfitrião ainda não informou as opções de qualidade.' : '');
}

function attachQuality(session, peer, channel) {
  if (session.peer !== peer || channel.label !== 'nightshare-quality-v1' || session.channel) return;
  session.channel = channel;
  channel.onmessage = ({ data }) => {
    if (session.peer !== peer || typeof data !== 'string' || data.length > 6200) return;
    let state;
    try { state = JSON.parse(data); } catch { return; }
    if (state?.type === 'chat' && session.chatEnabled) { chat.add(state); return; }
    if (state?.type !== 'state' || !Array.isArray(state.qualities) ||
        !Number.isInteger(state.viewers) || state.viewers < 0 || state.viewers > 4) return;
    session.metadata = true;
    session.chatEnabled = state.chat === true;
    get('viewerChatSection').hidden = !session.chatEnabled;
    if (!session.chatEnabled) chat.clear();
    session.choices = Object.keys(profiles).filter(key => state.qualities.includes(key));
    session.selected = session.choices.includes(state.selected) ? state.selected : 'auto';
    session.limitation = Object.hasOwn(limitations, state.limitation) ? limitations[state.limitation] : '';
    const removed = session.pendingQuality && !['auto', ...session.choices].includes(session.pendingQuality);
    if (session.pendingQuality === session.selected && !state.error) {
      player.notify('Qualidade: ' + (session.selected === 'auto' ? 'Automática' : qualityLabel(session.selected)));
    }
    if (state.error || removed || session.pendingQuality === session.selected) {
      clearTimeout(session.qualityTimeout);
      session.pendingQuality = null;
    }
    if (state.error || removed) session.qualityError = 'O anfitrião não pôde aplicar essa qualidade.';
    session.viewers = state.viewers;
    if (peer.connection.connectionState === 'connected') renderCount(session.viewers);
    renderQuality(session);
  };
  channel.onclose = () => {
    if (session.channel !== channel) return;
    resetQuality(session);
    renderCount();
  };
}
function resetQuality(session) {
  clearTimeout(session.qualityTimeout);
  const channel = session.channel;
  session.channel = null;
  if (channel) {
    channel.onmessage = channel.onclose = null;
    channel.close();
  }
  session.choices = [];
  session.pendingQuality = null;
  session.selected = 'auto';
  session.metadata = false;
  session.chatEnabled = false;
  get('viewerChatSection').hidden = true;
  chat.clear();
  session.limitation = '';
  session.viewers = undefined;
  session.qualityError = '';
  renderQuality(session);
}

function selectQuality(value) {
  const session = current;
  if (session?.channel?.readyState !== 'open' || session.pendingQuality ||
      (value !== 'auto' && !session.choices.includes(value))) return;
  try {
    session.channel.send(JSON.stringify({ quality: value }));
    session.pendingQuality = value;
    session.qualityError = '';
    session.qualityTimeout = setTimeout(() => {
      session.pendingQuality = null;
      session.qualityError = 'O anfitrião não confirmou a alteração.';
      renderQuality(session);
    }, 5000);
  } catch { session.qualityError = 'Não foi possível enviar a solicitação.'; }
  renderQuality(session);
}
for (const control of qualityControls) control.onchange = () => selectQuality(control.value);

function clearPeer(session) {
  clearTimeout(session.timeout);
  player.setConnected(false);
  const peer = session.peer;
  session.peer = null;
  resetQuality(session);
  const departure = peer ? session.send('leave').catch(() => {}) : undefined;
  if (peer) {
    peer.connection.ontrack = peer.connection.ondatachannel = peer.connection.onconnectionstatechange = null;
    peer.close();
  }
  player.setStream(null);
  renderCount();
  renderMetrics();
  return departure;
}
function finish(session, name, explanation) {
  if (!session || current !== session) return;
  current = undefined;
  clearInterval(session.check);
  clearInterval(session.stats);
  const departure = clearPeer(session);
  if (session.room) {
    leaving = Promise.allSettled([session.leaseCheck, departure]).then(() =>
      session.api.roomRequest(session.client, 'flux_release', { room_id: session.room }),
    ).catch(() => {});
  }
  player.reset();
  void session.signal?.close().catch(() => {});
  get('duration').textContent = '—';
  renderState(name, explanation);
}

async function sample(session) {
  if (current !== session || session.sampling) return;
  if (session.started) {
    const seconds = Math.floor((Date.now() - session.started) / 1000);
    get('duration').textContent = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
      .map(value => String(value).padStart(2, '0')).join(':');
  }
  if (document.hidden) return;
  const peer = session.peer;
  if (peer?.connection.connectionState !== 'connected') return;
  session.sampling = true;
  try {
    const report = await peer.connection.getStats();
    if (current !== session || session.peer !== peer || peer.connection.connectionState !== 'connected') return;
    const stats = readReceiveStats(report, peer.previous);
    peer.previous = stats.previous;
    renderMetrics(stats.metrics);
  } catch {
    if (current === session && session.peer === peer) renderMetrics();
  } finally { session.sampling = false; }
}

function attempt(session) {
  if (current !== session || session.peer) return;
  clearTimeout(session.timeout);
  if (!session.signal?.ready) {
    session.timeout = setTimeout(() => {
      if (current === session && !session.peer) {
        if (session.signal?.ready) attempt(session);
        else finish(session, 'error', 'O serviço de sinalização não respondeu. Verifique sua internet e tente novamente.');
      }
    }, 30000);
    return;
  }
  session.attempts = (session.attempts ?? 0) + 1;
  if (session.attempts > 4) {
    finish(session, 'error', 'A conexão WebRTC não foi estabelecida após quatro tentativas. Verifique a rede ou tente novamente.');
    return;
  }
  const id = crypto.randomUUID();
  const send = (type, data) => session.signal.send({ from: id, to: 'host', type, data });
  const peer = createPeer(send, retry, session.iceServers);
  session.id = id;
  session.peer = peer;
  session.send = send;
  const pc = peer.connection;

  function retry() {
    if (session.peer !== peer || current !== session) return;
    clearPeer(session);
    renderState(session.started ? 'reconnecting' : 'waiting');
    session.timeout = setTimeout(() => attempt(session), Math.min(10000, 1500 * 2 ** Math.max(0, session.attempts - 1)));
  }
  function deadline() {
    clearTimeout(session.timeout);
    session.timeout = setTimeout(retry, 30000);
  }

  pc.ondatachannel = ({ channel }) => attachQuality(session, peer, channel);
  pc.ontrack = ({ streams }) => {
    if (session.peer === peer && streams[0]) player.setStream(streams[0]);
  };
  pc.onconnectionstatechange = () => {
    if (session.peer !== peer) return;
    if (pc.connectionState === 'connected') {
      clearTimeout(session.timeout);
      const recovered = Boolean(session.started);
      session.started ??= Date.now();
      session.attempts = 0;
      renderState('live');
      if (recovered) player.notify('Conexão recuperada.');
      renderCount(session.viewers);
      renderQuality(session);
      void sample(session);
    }
    if (pc.connectionState === 'disconnected') {
      renderState('reconnecting');
      renderCount();
      renderMetrics();
      renderQuality(session);
      deadline();
    }
    if (pc.connectionState === 'failed') retry();
  };
  renderState(session.started ? 'reconnecting' : 'waiting');
  deadline();
  send('hello').catch(retry);
}

function receive(session, message) {
  if (current !== session || message?.from !== 'host') return;
  const { to, type, data } = message;
  if (to === '*' && type === 'end') return finish(session, 'ended');
  if (type === 'kicked') return finish(session, 'kicked');
  const peer = session.peer;
  if (!peer || to !== session.id) return;
  if (type === 'full') return finish(session, 'full');
  if (type === 'offer' && data?.type === 'offer') {
    const pc = peer.connection;
    peer.enqueue(async () => {
      await peer.remote(data);
      const answer = await pc.createAnswer();
      const stereo = preferStereo(answer);
      try {
        await pc.setLocalDescription(stereo);
      } catch (error) {
        if (stereo === answer || pc.signalingState !== 'have-remote-offer') throw error;
        await pc.setLocalDescription(answer);
      }
      if (session.peer === peer) await peer.sendDescription('answer', pc.localDescription.toJSON());
    });
  }
  if (type === 'ice' && data) peer.enqueue(() => peer.ice(data));
}

get('join').onclick = async () => {
  if (current || !validInvite()) return;
  const session = { invite: invite() };
  const secret = get('viewerPasswordField').hidden ? '' : get('viewerPassword').value;
  get('viewerPassword').value = '';
  current = session;
  renderState('connecting');
  try {
    await leaving;
    if (current !== session) return;
    const { connectBackend, roomRequest, signaling } = session.api = await import('./backend.js');
    if (current !== session) return;
    const client = session.client = await connectBackend();
    if (current !== session) return;
    const access = await roomRequest(client, 'flux_access', { invite: session.invite, password: secret || null });
    if (current !== session) {
      if (access?.status === 'ok' && !current) void roomRequest(client, 'flux_release', { room_id: access.room }).catch(() => {});
      return;
    }
    if (access?.status !== 'ok') return finish(session, Object.hasOwn(labels, access?.status) ? access.status : 'error');
    const room = session.room = access.room;
    session.iceServers = await loadTurnServers(client, room, 'viewer');
    if (current !== session) return;
    session.signal = signaling(client, room, message => receive(session, message), ready => {
      if (current !== session) return;
      if (ready) attempt(session);
      else if (session.signal && !session.peer) renderState('reconnecting');
    }, 'viewer', access.ticket);
    await session.signal.joined;
    if (current !== session) return;
    attempt(session);
    session.stats = setInterval(() => { void sample(session); }, 2000);
    session.check = setInterval(() => {
      if (session.leaseCheck || current !== session) return;
      session.leaseCheck = roomRequest(client, 'flux_access', { resume_room: room }).then(status => {
        if (status?.status !== 'ok') finish(session, status?.status === 'expired' ? 'ended' : Object.hasOwn(labels, status?.status) ? status.status : 'error');
      }).catch(() => {
        if (current === session && !session.peer) renderState('reconnecting');
      }).finally(() => { session.leaseCheck = null; });
    }, 20000);
  } catch { finish(session, 'error'); }
};
get('viewerPassword').onkeydown = event => { if (event.key === 'Enter') get('join').click(); };

function leave() { finish(current, 'invite', 'Você saiu da transmissão.'); }
get('leave').onclick = leave;
get('cancel').onclick = leave;
get('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(location.href);
    toast.show('Link copiado.');
  } catch { toast.show('Copie o link pela barra de endereços.', 'warning'); }
};
window.addEventListener('pagehide', leave);
function showInvite() {
  get('viewerPassword').value = '';
  const name = validInvite() ? 'invite' : 'invalid';
  if (current) finish(current, name);
  else renderState(name);
  toast.clear();
}
window.addEventListener('hashchange', showInvite);
showInvite();
