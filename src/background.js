const hostUrl = chrome.runtime.getURL('host.html');
const popupUrl = chrome.runtime.getURL('popup.html');
let opening;

async function openHost() {
  const { hostTabId } = await chrome.storage.session.get('hostTabId');
  if (Number.isInteger(hostTabId)) {
    try {
      const tab = await chrome.tabs.get(hostTabId);
      const host = await chrome.runtime.sendMessage({ type: 'nightshare:host-ping', tabId: hostTabId }).catch(() => null);
      if (tab.url === hostUrl || tab.pendingUrl === hostUrl || host?.ok) {
        await chrome.tabs.update(tab.id, { active: true });
        await chrome.windows.update(tab.windowId, { focused: true });
        return;
      }
    } catch { /* The previous host tab was closed. */ }
  }
  const tab = await chrome.tabs.create({ url: hostUrl });
  await chrome.storage.session.set({ hostTabId: tab.id });
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id) return;
  if (message?.type === 'nightshare:register' && sender.url === hostUrl && Number.isInteger(sender.tab?.id)) {
    chrome.storage.session.set({ hostTabId: sender.tab.id }).then(() => respond({ ok: true }), () => respond({ ok: false }));
    return true;
  }
  if (message?.type === 'nightshare:open' && sender.url === popupUrl) {
    opening ??= openHost().finally(() => { opening = undefined; });
    opening.then(() => respond({ ok: true }), () => respond({ ok: false }));
    return true;
  }
});

chrome.tabs.onRemoved.addListener(async (id) => {
  const { hostTabId } = await chrome.storage.session.get('hostTabId');
  if (id === hostTabId) await chrome.storage.session.remove('hostTabId');
});
chrome.tabs.onUpdated.addListener(async (id, change) => {
  if (!change.url || change.url === hostUrl) return;
  const { hostTabId } = await chrome.storage.session.get('hostTabId');
  if (id === hostTabId) await chrome.storage.session.remove('hostTabId');
});
