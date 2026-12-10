import './design.css';
import './icons.js';
import './style.css';
import './popup.css';
import './room.css';
import { normalizePreferences, profileFor } from './profiles.js';
import { notification } from './notification.js';
import { createChat } from './chat.js';

const get = id => document.getElementById(id);
const toast = notification(get('popupNotice'));
const controls = ['quality','fps','mode','bitrate','profile','audio'].map(get);
const key = 'nightshare.preferences.v1';
let polling = false, sending = false, link = '', notice = '', previousPhase;
let prepared = false;
const rpc = (action, data = {}) => chrome.runtime.sendMessage({ target: 'worker', action, ...data });
const chat = createChat(get('hostChat'), async text => {
  if (!(await rpc('chat', { text }))?.ok) throw new Error();
});
let previousSettings, previousParticipants;
function preferences() {
  return normalizePreferences({
    quality: get('quality').value, fps: get('fps').value, profile: get('profile').value,
    bitrate: get('mode').value === 'auto' ? 'auto' : get('bitrate').value, audio: get('audio').checked,
  });
}
function setPreferences(p) {
  p = normalizePreferences(p);
  for (const id of ['quality','fps','profile']) get(id).value = p[id];
  get('mode').value = p.bitrate === 'auto' ? 'auto' : 'manual';
  get('bitrate').value = p.bitrate === 'auto' ? '8' : p.bitrate;
  get('audio').checked = p.audio;
}
const number = value => value.toLocaleString('pt-BR', { maximumFractionDigits: 2 });
const display = (value, unit, divisor = 1) => Number.isFinite(value) ? number(value / divisor) + ' ' + unit : 'Indisponível';
const dimensions = ({ width, height }) => width && height ? width + ' × ' + height : 'Indisponível';
const valid = () => get('mode').value === 'auto' || get('bitrate').validity.valid;
function estimate() {
  get('manualBitrate').hidden = get('mode').value !== 'manual';
  get('estimate').textContent = valid() ? 'Até ' + display(profileFor(preferences()).bitrate, 'Mbps', 1e6) + ' de vídeo por espectador.' : 'Informe um limite entre 0,25 e 35 Mbps.';
}
try {
  const saved = JSON.parse(localStorage.getItem(key) || '{}');
  setPreferences(saved);
  const previousManual = normalizePreferences({ bitrate: saved?.manualBitrate }).bitrate;
  if (get('mode').value === 'auto' && previousManual !== 'auto') get('bitrate').value = previousManual;
} catch { setPreferences({}); }
estimate();
for (const control of controls) control.addEventListener('change', () => {
  if (valid()) {
    try { localStorage.setItem(key, JSON.stringify({ ...preferences(), manualBitrate: get('bitrate').value })); } catch {}
  }
  estimate();
});
get('weakInternet').onclick = () => {
  setPreferences({ quality: '480', fps: '30', bitrate: '0.6', profile: 'video', audio: get('audio').checked });
  try { localStorage.setItem(key, JSON.stringify({ ...preferences(), manualBitrate: '0.6' })); } catch {}
  estimate();
};
const labels = { idle:'Pronto', selecting:'Selecionando', starting:'Conectando', live:'Ao vivo', switching:'Trocando fonte', reconnecting:'Reconectando', stopping:'Encerrando', error:'Falha' };
const health = { excellent: 'Excelente', good: 'Boa', unstable: 'Instável', poor: 'Ruim' };
function renderStats(data) {
  if (!get('statistics').open) return;
  const { stats, prefs } = data;
  const peers = stats?.peers || [];
  const container = get('peerStats');
  const signature = JSON.stringify([stats, prefs, data.viewers, data.width, data.height, data.fps]);
  if (container.dataset.signature === signature) return;
  container.dataset.signature = signature;
  container.replaceChildren();
  get('statsSummary').textContent = prefs
    ? 'Configurada: ' + dimensions(profileFor(prefs)) + ' · ' + prefs.fps + ' FPS · ' +
      display(profileFor(prefs).bitrate, 'Mbps', 1e6) + ' por espectador\n' +
      'Capturada: ' + dimensions(data) + ' · ' + display(peers.find(p => p.captureFps != null)?.captureFps, 'FPS medidos') +
      (data.fps ? ' (até ' + number(data.fps) + ' FPS pela track)' : '') + '\n' +
      'Upload acumulado medido: ' + display(stats?.upload, 'MB', 1e6) + ' · Espectadores: ' + data.viewers
    : 'Disponíveis durante a transmissão.';
  const limitation = { none: 'Nenhuma', cpu: 'Codificação', bandwidth: 'Rede', other: 'Outra' };
  for (const peer of peers) {
    const card = document.createElement('section');
    card.className = 'peer-stats';
    const title = document.createElement('strong');
    title.textContent = 'Conexão ' + peer.number + ' · ' + (health[peer.health] || 'Aguardando métricas');
    title.dataset.health = peer.health || '';
    const metrics = document.createElement('p');
    metrics.className = 'settings-note';
    metrics.textContent =
      'Enviada: ' + dimensions(peer) + ' · ' + display(peer.fps, 'FPS') + ' · ' + display(peer.videoRate, 'Mbps', 1e6) + '\n' +
      'RTT: ' + display(peer.rtt, 'ms', 0.001) + ' · Perda: ' + display(peer.loss, '%', 0.01) + '\n' +
      'Bitrate disponível: ' + display(peer.available, 'Mbps', 1e6) + '\n' +
      'Codecs: ' + (peer.videoCodec || 'vídeo indisponível') + ' · ' + (peer.audioCodec || 'áudio indisponível') + '\n' +
      'Limitação: ' + (limitation[peer.limitation] || 'Indisponível') +
      (peer.limitsUnavailable ? '\nO navegador não aceitou os novos limites.' : '');
    card.append(title, metrics);
    container.append(card);
  }
}
function elapsed(time) {
  const seconds = time ? Math.max(0, Math.floor((Date.now() - time) / 1000)) : 0;
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map(n => String(n).padStart(2,'0')).join(':');
}
function render(data) {
  const phase = data.phase || 'idle', active = !!data.link, locked = !!data.busy || sending;
  if (previousPhase && previousPhase !== phase && !sending) notice = '';
  if (previousPhase === 'reconnecting' && phase === 'live') toast.show('Conexão recuperada.');
  previousPhase = phase;
  get('state').textContent = labels[phase] || 'Pronto';
  get('state').dataset.phase = phase;
  link = data.link || '';
  get('live').hidden = !active;
  get('start').hidden = active;
  get('start').disabled = !prepared || locked || !['idle','error'].includes(phase);
  for (const id of ['switch','stop']) get(id).disabled = locked;
  controls.forEach(control => { control.disabled = locked; });
  get('apply').hidden = !active;
  get('apply').disabled = locked;
  if (get('invite').value !== link) get('invite').value = link;
  get('viewers').textContent = data.settings ? (data.viewers || 0) + ' de ' + data.settings.limit : data.viewers || 0;
  get('duration').textContent = elapsed(data.startedAt);
  get('source').textContent = [data.source || 'Fonte selecionada', data.width && data.height ? data.width + ' × ' + data.height : '', data.fps ? Math.round(data.fps) + ' FPS' : ''].filter(Boolean).join(' · ');
  get('audioState').textContent = data.audio ? 'Áudio da fonte ativo' : 'Sem áudio da fonte';
  get('audioState').classList.toggle('audio-active', !!data.audio);
  get('audioState').dataset.tone = !data.audio && data.prefs?.audio ? 'warning' : '';
  get('status').dataset.tone = phase === 'error' || notice ? 'error' : phase === 'reconnecting' ? 'warning' : '';
  get('status').textContent = notice || data.message || 'Pronto para compartilhar.';
  estimate();
  renderStats(data);
  renderRoom(data, active, locked);
}
function renderRoom(data, active, busy) {
  const settings = data.settings;
  get('roomManagement').hidden = get('roomParticipants').hidden = !active || !settings;
  get('hostChat').hidden = !active || !settings?.chat;
  if (get('hostChat').hidden) chat.clear();
  else for (const entry of data.chat ?? []) chat.add(entry);
  const signature = JSON.stringify(settings);
  if (signature !== previousSettings) {
    previousSettings = signature;
    if (settings) {
      get('roomLimit').value = settings.limit;
      get('roomLocked').checked = settings.locked;
      get('roomChatEnabled').checked = settings.chat;
      get('roomProtection').textContent = (settings.protected ? 'Sala com senha.' : 'Sala sem senha.') +
        (settings.locked ? ' Novas entradas bloqueadas.' : '');
    }
  }
  const people = data.participants ?? [];
  const participants = JSON.stringify(people);
  if (participants !== previousParticipants) {
    previousParticipants = participants;
    const rows = people.map(peer => {
      const row = document.createElement('p');
      row.className = 'settings-note';
      const detail = document.createElement('span');
      const state = peer.state === 'connected' ? 'Conectado' : 'Reconectando';
      const requested = peer.quality === 'auto' ? 'Automática' : peer.quality + 'p';
      const time = document.createElement('time');
      time.dataset.since = peer.since;
      detail.append('Espectador ' + String(peer.number).padStart(2, '0') + ' · ' + state + '\n',
        time, ' · ' + requested + ' · ' + dimensions(peer));
      const button = document.createElement('button');
      button.className = 'danger';
      button.type = 'button';
      button.textContent = 'Remover';
      button.setAttribute('aria-label', 'Remover espectador ' + peer.number);
      button.onclick = () => manage('kick', { ticket: peer.ticket });
      row.append(detail, button);
      return row;
    });
    if (!rows.length) {
      const empty = document.createElement('p');
      empty.className = 'settings-note';
      empty.textContent = 'Nenhum espectador conectado.';
      rows.push(empty);
    }
    get('participantList').replaceChildren(...rows);
  }
  for (const time of get('participantList').querySelectorAll('time[data-since]')) time.textContent = elapsed(Number(time.dataset.since));
  for (const item of document.querySelectorAll('#roomManagement button, #roomManagement input, #roomManagement select, #roomParticipants button')) {
    item.disabled = busy || (item.id === 'removePassword' && !settings?.protected);
  }
}
async function refresh() {
  if (polling) return;
  polling = true;
  try {
    const data = await rpc('status', { includeStats: get('statistics').open });
    if (data?.phase) render(data);
    else throw new Error(data?.message || 'Estado indisponível.');
  } catch (error) {
    get('status').dataset.tone = 'error';
    get('status').textContent = 'Não foi possível consultar a extensão: ' + error.message;
    get('start').disabled = true;
  } finally { polling = false; }
}
async function action(name) {
  if (sending) return;
  if (['start', 'quality'].includes(name) && !valid()) { get('bitrate').reportValidity(); return; }
  notice = '';
  sending = true;
  for (const id of ['start','switch','stop','apply']) get(id).disabled = true;
  controls.forEach(control => { control.disabled = true; });
  try {
    const prefs = preferences();
    const capture = name === 'start' || name === 'switch';
    const result = await (capture
      ? chrome.runtime.sendMessage({ target: 'engine', action: name, prefs })
      : rpc(name, { prefs }));
    if (result?.ok && result.message) toast.show(result.message);
    else if (result?.message) notice = result.message;
  } catch { notice = 'Não foi possível concluir a operação. Reabra o popup e tente novamente.'; }
  finally { sending = false; await refresh(); }
}
get('start').onclick = () => action('start');
get('switch').onclick = () => action('switch');
function confirmRoom(message) {
  const dialog = get('roomConfirmation');
  get('roomConfirmationText').textContent = message;
  dialog.returnValue = 'cancel';
  return new Promise(resolve => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), { once: true });
    dialog.showModal();
  });
}
async function manage(operation, options = {}) {
  if (sending) return;
  sending = true;
  try {
    const result = await rpc('manage', { operation, options });
    if (result?.ok) { notice = ''; toast.show(operation === 'rotate' ? 'Novo link disponível.' : 'Sala atualizada.'); }
    else notice = result?.message || 'Não foi possível atualizar a sala.';
  } catch { notice = 'Não foi possível atualizar a sala.'; }
  finally { sending = false; await refresh(); }
}
get('roomSettings').onsubmit = event => {
  event.preventDefault();
  return manage('settings', { limit: Number(get('roomLimit').value), locked: get('roomLocked').checked, chat: get('roomChatEnabled').checked });
};
get('roomPasswordForm').onsubmit = event => {
  event.preventDefault();
  const input = get('roomPassword');
  const password = input.value;
  input.value = '';
  if (new TextEncoder().encode(password).length > 72) {
    toast.show('A senha excede 72 bytes.', 'warning');
    return;
  }
  return manage('password', { password });
};
get('removePassword').onclick = () => manage('password', { password: null });
get('rotateInvite').onclick = async () => {
  if (await confirmRoom('O link anterior deixará de aceitar novos espectadores.')) await manage('rotate');
};
get('kickAll').onclick = async () => {
  if (await confirmRoom('Remover todos os espectadores e revogar seus acessos a esta sala?')) await manage('kick_all');
};
get('manageStop').onclick = get('stop').onclick = async () => {
  if (await confirmRoom('Encerrar a transmissão para todos os espectadores?')) await action('stop');
};
get('apply').onclick = () => action('quality');
get('statistics').ontoggle = () => { if (get('statistics').open) void refresh(); };
get('copy').onclick = async () => {
  if (!link) return;
  try { await navigator.clipboard.writeText(link); toast.show('Link copiado.'); }
  catch { get('invite').select(); toast.show('Pressione Ctrl+C para copiar.', 'warning'); }
};
void rpc('prepare').then(result => {
  prepared = result?.ok === true;
  if (!prepared) notice = result?.message || 'Não foi possível preparar a captura.';
}).catch(() => { notice = 'Não foi possível preparar a captura.'; }).finally(refresh);
const timer = setInterval(refresh, 1000);
window.addEventListener('pagehide', () => { clearInterval(timer); toast.clear(); }, { once: true });
