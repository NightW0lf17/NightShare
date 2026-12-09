import './style.css';
import { normalizePreferences, profileFor } from './profiles.js';

const get = id => document.getElementById(id);
const controls = ['quality','fps','bitrate','audio'].map(get);
const key = 'nightshare.preferences.v1';
let polling = false, sending = false, link = '', notice = '', previousPhase;
const rpc = (action, data = {}) => chrome.runtime.sendMessage({ target: 'worker', action, ...data });
function preferences() {
  return normalizePreferences({ quality: get('quality').value, fps: get('fps').value, bitrate: get('bitrate').value, audio: get('audio').checked });
}
function setPreferences(p) {
  p = normalizePreferences(p);
  for (const id of ['quality','fps','bitrate']) get(id).value = p[id];
  get('audio').checked = p.audio;
}
function estimate() { get('estimate').textContent = 'Até ' + (profileFor(preferences()).bitrate / 1_000_000).toLocaleString('pt-BR') + ' Mbps de vídeo por espectador.'; }
try { setPreferences(JSON.parse(localStorage.getItem(key) || '{}')); } catch { setPreferences({}); }
estimate();
for (const control of controls) control.addEventListener('change', () => {
  try { localStorage.setItem(key, JSON.stringify(preferences())); } catch {}
  estimate();
});
const labels = { idle:'Pronto', selecting:'Selecionando', starting:'Conectando', live:'Ao vivo', switching:'Trocando fonte', reconnecting:'Reconectando', stopping:'Encerrando', error:'Falha' };
function elapsed(time) {
  const seconds = time ? Math.max(0, Math.floor((Date.now() - time) / 1000)) : 0;
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map(n => String(n).padStart(2,'0')).join(':');
}
function render(data) {
  const phase = data.phase || 'idle', active = !!data.link, locked = !!data.busy || sending;
  if (previousPhase && previousPhase !== phase && !sending) notice = '';
  previousPhase = phase;
  get('state').textContent = labels[phase] || 'Pronto';
  get('state').dataset.phase = phase;
  link = data.link || '';
  get('live').hidden = !active;
  get('start').hidden = active;
  get('start').disabled = locked || !['idle','error'].includes(phase);
  for (const id of ['switch','stop']) get(id).disabled = locked;
  for (const id of ['quality','fps','bitrate']) {
    if (active && data.prefs) get(id).value = data.prefs[id];
    get(id).disabled = active || locked;
  }
  get('audio').disabled = locked;
  get('invite').value = link;
  get('viewers').textContent = data.viewers || 0;
  get('duration').textContent = elapsed(data.startedAt);
  get('source').textContent = [data.source || 'Fonte selecionada', data.width && data.height ? data.width + ' × ' + data.height : '', data.fps ? Math.round(data.fps) + ' FPS' : ''].filter(Boolean).join(' · ');
  get('audioState').textContent = data.audio ? '● Áudio da fonte ativo' : '○ Sem áudio da fonte';
  get('audioState').classList.toggle('audio-active', !!data.audio);
  get('status').textContent = notice || data.message || 'Pronto para compartilhar.';
  estimate();
}
async function refresh() {
  if (polling) return;
  polling = true;
  try {
    const data = await rpc('status');
    if (data?.phase) render(data);
    else throw new Error(data?.message || 'Estado indisponível.');
  } catch (error) {
    get('status').textContent = 'Não foi possível consultar a extensão: ' + error.message;
    get('start').disabled = true;
  } finally { polling = false; }
}
async function action(name) {
  if (sending) return;
  notice = '';
  sending = true;
  for (const id of ['start','switch','stop']) get(id).disabled = true;
  try {
    const result = await rpc(name, { prefs: preferences() });
    if (result?.message) notice = result.message;
  } catch (error) { notice = error.message; }
  finally { sending = false; await refresh(); }
}
get('start').onclick = () => action('start');
get('switch').onclick = () => action('switch');
get('stop').onclick = () => action('stop');
get('copy').onclick = async () => {
  if (!link) return;
  try { await navigator.clipboard.writeText(link); notice = 'Link copiado!'; }
  catch { get('invite').select(); notice = 'Pressione Ctrl+C para copiar.'; }
  get('status').textContent = notice;
};
void refresh();
setInterval(refresh, 1000);
