export function createChat(details, send) {
  const list = details.querySelector('.chat-log');
  const counter = details.querySelector('.chat-count');
  const form = details.querySelector('form');
  const input = form.querySelector('input');
  const status = details.querySelector('.chat-status');
  let last = 0;
  let unread = 0;
  let lastSend = -Infinity;
  const time = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' });
  function showCount() {
    counter.hidden = unread === 0;
    counter.textContent = unread + ' não lidas';
  }
  details.addEventListener('toggle', () => {
    if (details.open) { unread = 0; showCount(); }
  });
  form.onsubmit = async event => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text || [...text].length > 500 || performance.now() - lastSend < 1000) {
      status.textContent = 'Digite até 500 caracteres e aguarde entre os envios.';
      return;
    }
    lastSend = performance.now();
    try {
      await send(text);
      input.value = '';
      status.textContent = '';
    } catch { status.textContent = 'Não foi possível enviar a mensagem.'; }
  };
  return {
    add(entry) {
      if (!Number.isSafeInteger(entry?.id) || entry.id <= last || typeof entry.text !== 'string' ||
          entry.text.length > 1000 || (entry.number !== null && !Number.isSafeInteger(entry.number)) ||
          !Number.isFinite(entry.at) || Math.abs(entry.at) > 8.64e15) return;
      last = entry.id;
      const item = document.createElement('li');
      const label = document.createElement('strong');
      const text = document.createElement('p');
      label.textContent = (entry.number === null ? 'Anfitrião' : 'Espectador ' + String(entry.number).padStart(2, '0')) +
        ' · ' + time.format(entry.at);
      text.textContent = entry.text;
      item.append(label, text);
      list.append(item);
      if (list.childElementCount > 60) list.firstElementChild.remove();
      if (details.open) list.scrollTop = list.scrollHeight;
      else { unread = Math.min(60, unread + 1); showCount(); }
    },
    clear() {
      list.replaceChildren();
      last = unread = 0;
      lastSend = -Infinity;
      input.value = status.textContent = '';
      showCount();
    },
  };
}
