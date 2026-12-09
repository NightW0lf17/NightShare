import { normalizePreferences } from './profiles.js';

const offscreenUrl = chrome.runtime.getURL('offscreen.html');
const popupUrl = chrome.runtime.getURL('popup.html');
const idle = { phase: 'idle', link: '', viewers: 0, message: 'Pronto para compartilhar.' };
let operation;
let creating;

async function hasDocument() {
  const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [offscreenUrl] });
  return contexts.length > 0;
}
async function ensureDocument() {
  if (await hasDocument()) return;
  creating ??= chrome.offscreen.createDocument({
    url: 'offscreen.html',
    reasons: ['DISPLAY_MEDIA', 'WEB_RTC'],
    justification: 'Manter a transmissão de tela e áudio escolhida pelo usuário quando o popup fechar.',
  }).finally(() => { creating = undefined; });
  await creating;
}
function callEngine(action, data = {}) {
  return chrome.runtime.sendMessage({ target: 'engine', action, ...data });
}
async function snapshot(includeStats = false) {
  if (!await hasDocument()) return idle;
  return await callEngine('status', { includeStats }) || idle;
}
async function badge(phase) {
  const labels = { idle: '', selecting: '…', starting: '…', live: 'LIVE', switching: 'LIVE', reconnecting: '…', stopping: '…', error: '!' };
  const colors = { live: '#16a34a', switching: '#16a34a', error: '#dc2626' };
  await chrome.action.setBadgeBackgroundColor({ color: colors[phase] || '#a16207' });
  await chrome.action.setBadgeText({ text: labels[phase] || '' });
  await chrome.action.setTitle({ title: phase === 'live' || phase === 'switching' ? 'NightShare — transmitindo' : 'NightShare' });
}
async function stop() {
  if (operation) return { ok: false, message: 'Aguarde ou cancele o seletor de fonte.' };
  const task = (async () => {
    if (!await hasDocument()) return { ok: true, message: 'Nenhuma transmissão ativa.' };
    return await callEngine('stop');
  })();
  operation = { action: 'stop', task };
  try { return await task; }
  finally {
    const state = await snapshot().catch(() => idle);
    await badge(state.phase).catch(() => {});
    operation = undefined;
  }
}
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || message?.target !== 'worker') return;
  if (sender.url === offscreenUrl && message.action === 'state') {
    void badge(message.phase).catch(() => {});
    respond({ ok: true }); return;
  }
  if (sender.url !== popupUrl) return;
  let task;
  if (message.action === 'prepare') {
    task = ensureDocument().then(() => ({ ok: true }));
  } else if (message.action === 'status') {
    task = snapshot(message.includeStats === true).then(data => {
      if (operation) return { ...data, busy: true, phase: 'stopping' };
      return data;
    });
  } else if (message.action === 'quality') {
    task = operation ? Promise.resolve({ ok: false, message: 'Uma operação já está em andamento.' })
      : callEngine('quality', { prefs: normalizePreferences(message.prefs) });
  } else if (message.action === 'manage' || message.action === 'chat') {
    task = callEngine(message.action, { operation: message.operation, options: message.options, text: message.text });
  } else if (message.action === 'stop') task = stop();
  if (!task) return;
  task.then(respond, () => respond({ ok: false, message: 'Não foi possível consultar ou atualizar a transmissão.' }));
  return true;
});
chrome.runtime.onStartup.addListener(() => { void badge('idle').catch(() => {}); });
chrome.runtime.onInstalled.addListener(() => { void badge('idle').catch(() => {}); });
