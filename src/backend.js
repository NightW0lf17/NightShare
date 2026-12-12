import { createClient } from '@supabase/supabase-js';

let client;

export async function connectBackend() {
  const url = import.meta.env.VITE_SUPABASE_URL;
  const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error('Configure o Supabase no arquivo .env e gere a compilação novamente.');
  client ??= createClient(url, key);
  const { data, error } = await client.auth.getSession();
  if (error) throw error;
  if (!data.session) {
    const result = await client.auth.signInAnonymously();
    if (result.error) throw result.error;
  }
  return client;
}

export async function roomRequest(client, method, args) {
  const { data, error } = await client.rpc(method, args);
  if (error) throw error;
  return data;
}

export function signaling(client, room, receive, onStatus, role) {
  const channel = (direction) => client.channel('fluxshare:' + room + ':' + direction, {
    config: { private: true, broadcast: { ack: true } },
  });
  const outbound = channel(role);
  const inbound = channel(role === 'host' ? 'viewer' : 'host');
  inbound.on('broadcast', { event: 'signal' }, ({ payload }) => receive(payload));
  const connected = new Set();
  const joined = Promise.all([outbound, inbound].map(socket => new Promise((resolve, reject) => {
    socket.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        connected.add(socket);
        resolve();
      } else {
        connected.delete(socket);
        reject(new Error('Não foi possível conectar à sinalização.'));
      }
      onStatus?.(connected.size === 2);
    });
  })));
  return {
    joined,
    get ready() { return connected.size === 2; },
    async send(message) {
      if (!this.ready) throw new Error('Sinalização indisponível.');
      if (await outbound.send({ type: 'broadcast', event: 'signal', payload: message }) !== 'ok') {
        throw new Error('Falha ao enviar sinal WebRTC.');
      }
    },
    close: async () => {
      await Promise.all([outbound, inbound].map(socket => client.removeChannel(socket)));
    },
  };
}
