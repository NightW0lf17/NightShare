import { createClient } from '@supabase/supabase-js';

let client;
let connecting;

export function connectBackend() {
  connecting ??= authenticate().finally(() => { connecting = undefined; });
  return connecting;
}

async function authenticate() {
  const url = import.meta.env.VITE_SUPABASE_URL;
  const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error('Configure o Supabase antes de compilar.');
  client ??= createClient(url, key);
  const { data, error } = await client.auth.getSession();
  if (error) throw new Error('A autenticação está indisponível.');
  if (!data.session && (await client.auth.signInAnonymously()).error) {
    throw new Error('Não foi possível autenticar a sessão.');
  }
  return client;
}

export async function roomRequest(client, method, args) {
  const { data, error } = await client.rpc(method, args).abortSignal(AbortSignal.timeout(10_000));
  if (error) throw new Error('Não foi possível concluir a operação da sala.');
  return data;
}

const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const inbound = {
  host: new Set(['hello', 'answer', 'ice', 'leave', 'revoked']),
  viewer: new Set(['offer', 'ice', 'end', 'kicked', 'full']),
};
export function signaling(client, room, receive, onStatus, role, ticket) {
  const isHost = role === 'host';
  const channel = client.channel('nightshare-secure:' + (isHost ? room + ':owner' : ticket + ':viewer'), {
    config: { private: true },
  });
  let ready = false;
  let closed = false;
  let epoch;
  channel.on('broadcast', { event: 'signal' }, ({ payload }) => {
    if (!ready || !payload || !inbound[role].has(payload.type)) return;
    if (isHost) {
      if (payload.type === 'revoked') {
        if (payload.from === 'server' && payload.to === 'host' && uuid.test(payload.ticket)) receive(payload);
        return;
      }
      if (payload.to !== 'host' || !uuid.test(payload.from) || !uuid.test(payload.epoch)) return;
    } else {
      if (payload.from !== 'host') return;
      if (payload.type === 'end') {
        if (payload.to !== '*') return;
      } else if (payload.to !== ticket || (payload.type !== 'kicked' && payload.epoch !== epoch)) return;
    }
    if (payload.type === 'ice' && (typeof payload.data?.candidate !== 'string' || !payload.data.candidate.startsWith('candidate:'))) return;
    if (['offer', 'answer'].includes(payload.type) && (payload.data?.type !== payload.type || typeof payload.data.sdp !== 'string')) return;
    receive(!isHost && !['end', 'kicked'].includes(payload.type) ? { ...payload, to: epoch } : payload);
  });
  const joined = new Promise((resolve, reject) => {
    channel.subscribe(status => {
      if (closed) return;
      ready = status === 'SUBSCRIBED';
      if (ready) resolve();
      else reject(new Error('Não foi possível conectar à sinalização.'));
      onStatus?.(ready);
    });
  });
  return {
    joined,
    get ready() { return ready; },
    async send(message) {
      if (!ready) throw new Error('Sinalização indisponível.');
      if (!isHost && message.type === 'hello') epoch = message.from;
      const envelope = { to: message.to, type: message.type, data: message.data, epoch: isHost ? message.epoch : message.from };
      if (!await roomRequest(client, 'flux_emit', { room_id: room, envelope })) {
        throw new Error('Sinal rejeitado.');
      }
    },
    close: async () => {
      closed = true;
      ready = false;
      await client.removeChannel(channel);
    },
  };
}
