import { normalizePreferences } from './profiles.js';

const offscreenUrl = chrome.runtime.getURL('offscreen.html');
const popupUrl = chrome.runtime.getURL('popup.html');
const idle = { phase: 'idle', link: '', viewers: 0, message: 'Pronto para compartilhar.' };
let operation;
let lastMessage = '';
let creating;

async function hasDocument() {
  const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [offscreenUrl] });
  return contexts.length > 0;
}
async function ensureDocument() {
  if (await hasDocument()) return;
  creating ??= chrome.offscreen.createDocument({
    url: 'offscreen.html',
    reasons: ['USER_MEDIA', 'WEB_RTC'],
    justification: 'Manter a transmissão de tela e áudio escolhida pelo usuário quando o popup fechar.',
  }).finally(() => { creating = undefined; });
  await creating;
}
function callEngine(action, data = {}) {
  return chrome.runtime.sendMessage({ target: 'engine', action, ...data });
}
async function snapshot() {
  if (!await hasDocument()) return { ...idle, message: lastMessage || idle.message };
  return await callEngine('status') || idle;
}
async function badge(phase) {
  const labels = { idle: '', selecting: '…', starting: '…', live: 'LIVE', switching: 'LIVE', reconnecting: '…', stopping: '…', error: '!' };
  const colors = { live: '#16a34a', switching: '#16a34a', error: '#dc2626' };
  await chrome.action.setBadgeBackgroundColor({ color: colors[phase] || '#a16207' });
  await chrome.action.setBadgeText({ text: labels[phase] || '' });
  await chrome.action.setTitle({ title: phase === 'live' || phase === 'switching' ? 'NightShare — transmitindo' : 'NightShare' });
}
function chooseSource(audio) {
  return new Promise((resolve, reject) => {
    try {
      chrome.desktopCapture.chooseDesktopMedia(audio ? ['tab','window','screen','audio'] : ['tab','window','screen'], (streamId, options) => {
        const error = chrome.runtime.lastError;
        if (error) reject(new Error(error.message));
        else resolve({ streamId, audio: !!options?.canRequestAudioTrack });
      });
    } catch (error) { reject(error); }
  });
}
async function changeSource(action, prefs) {
  if (operation) return { ok: false, message: 'Uma operação já está em andamento.' };
  // Lock synchronously; the chooser belongs to the worker, not the disposable popup.
  const task = (async () => {
    const before = await snapshot();
    if (action === 'start' && before.phase !== 'idle' && before.phase !== 'error') return { ok: false, message: 'Já existe uma transmissão.' };
    if (action === 'switch' && !['live','reconnecting'].includes(before.phase)) return { ok: false, message: 'Não há transmissão ativa.' };
    await ensureDocument();
    await badge(action === 'switch' ? 'switching' : 'selecting');
    const source = await chooseSource(prefs.audio);
    if (!source.streamId) {
      await badge(before.phase);
      return { ok: false, message: 'Seleção cancelada. Nenhuma fonte foi alterada.' };
    }
    return await callEngine(action, { source, prefs });
  })();
  operation = { action, task };
  try {
    const result = await task;
    lastMessage = result?.ok ? '' : (result?.message || '');
    return result;
  } catch (error) {
    lastMessage = error.message;
    return { ok: false, message: error.message };
  } finally {
    operation = undefined;
    const state = await snapshot().catch(() => idle);
    await badge(state.phase).catch(() => {});
  }
}
async function stop() {
  if (operation) return { ok: false, message: 'Aguarde ou cancele o seletor de fonte.' };
  if (!await hasDocument()) return { ok: true, message: 'Nenhuma transmissão ativa.' };
  const task = callEngine('stop');
  operation = { action: 'stop', task };
  try { return await task; } finally { operation = undefined; await badge('idle').catch(() => {}); }
}
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || message?.target !== 'worker') return;
  if (sender.url === offscreenUrl && message.action === 'state') {
    lastMessage = '';
    void badge(message.phase).catch(() => {});
    respond({ ok: true }); return;
  }
  if (sender.url !== popupUrl) return;
  let task;
  if (message.action === 'status') {
    task = snapshot().then(data => {
      if (operation) return { ...data, busy: true, phase: operation.action === 'switch' ? 'switching' : operation.action === 'stop' ? 'stopping' : data.phase === 'idle' || data.phase === 'error' ? 'selecting' : data.phase };
      return { ...data, message: lastMessage || data.message, busy: false };
    });
  } else if (message.action === 'start' || message.action === 'switch') {
    task = changeSource(message.action, normalizePreferences(message.prefs));
  } else if (message.action === 'stop') task = stop();
  if (!task) return;
  task.then(respond, error => respond({ ok: false, message: error.message }));
  return true;
});
chrome.runtime.onStartup.addListener(() => { void badge('idle'); });
chrome.runtime.onInstalled.addListener(() => { void badge('idle'); });
