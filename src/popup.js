import './style.css';
const get = id => document.getElementById(id);
let link = '';
let polling = false;
let stopping = false;
async function refresh() {
  if (polling || stopping) return;
  polling = true;
  try {
    const data = await chrome.runtime.sendMessage({ type: 'nightshare:status' }).catch(() => null);
    get('state').textContent = data?.state || 'Pronto';
    link = data?.link || '';
    get('copy').hidden = !link;
    get('stop').hidden = !data?.active;
    get('open').textContent = data?.busy ? 'Abrir transmissão' : 'Abrir painel e configurações';
  } finally { polling = false; }
}
get('open').onclick = async () => {
  get('open').disabled = true;
  const result = await chrome.runtime.sendMessage({ type: 'nightshare:open' }).catch(() => null);
  if (result?.ok) window.close();
  else {
    get('status').textContent = 'Não foi possível abrir o painel. Tente novamente.';
    get('open').disabled = false;
  }
};
get('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(link);
    get('status').textContent = 'Link copiado.';
  } catch { get('status').textContent = 'Abra o painel para copiar o link.'; }
};
get('stop').onclick = async () => {
  stopping = true;
  get('stop').disabled = true;
  const result = await chrome.runtime.sendMessage({ type: 'nightshare:stop' }).catch(() => null);
  get('status').textContent = result?.ok ? 'Transmissão encerrada.' : 'Abra o painel para conferir a transmissão.';
  get('stop').disabled = false;
  stopping = false;
  await refresh();
};
void refresh();
setInterval(refresh, 1000);
