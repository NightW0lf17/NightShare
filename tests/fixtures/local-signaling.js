const room = 'nightshare-test';
const invite = 'a'.repeat(64);
const renewed = 'c'.repeat(64);
const roomKey = 'nightshare.test.room';
const inviteKey = 'nightshare.test.invite';
const activeKey = 'nightshare.test.active';
let settings = { limit: 4, locked: false, chat: false, protected: false };
export const fixtureMetrics = { heartbeats: 0, failedHeartbeats: 0, failNextHeartbeat: false };

export async function connectBackend() { return { ticket: crypto.randomUUID() }; }

export async function roomRequest(client, method, args) {
  if (method === 'flux_create') {
    localStorage.setItem(roomKey, room);
    localStorage.setItem(inviteKey, invite);
    localStorage.setItem(activeKey, '[]');
    return { id: room, invite };
  }
  if (method === 'flux_access') {
    if (args.invite !== undefined && ![invite, renewed].includes(args.invite)) return { status: 'invalid' };
    if (!localStorage.getItem(roomKey)) return { status: 'expired' };
    if (args.invite && args.invite !== localStorage.getItem(inviteKey)) return { status: 'rotated' };
    const active = new Set(JSON.parse(localStorage.getItem(activeKey)));
    active.add(client.ticket);
    localStorage.setItem(activeKey, JSON.stringify([...active]));
    return { status: 'ok', room, ticket: client.ticket };
  }
  if (method === 'flux_end') localStorage.removeItem(roomKey);
  if (method === 'flux_renew') return localStorage.getItem(roomKey) === room;
  if (method === 'flux_manage') {
    if (args.operation === 'heartbeat') {
      fixtureMetrics.heartbeats++;
      if (fixtureMetrics.failNextHeartbeat) {
        fixtureMetrics.failNextHeartbeat = false;
        fixtureMetrics.failedHeartbeats++;
        throw new Error('Synthetic heartbeat outage');
      }
    }
    if (args.operation === 'settings') settings = { ...settings, ...args.options };
    if (args.operation === 'rotate') localStorage.setItem(inviteKey, renewed);
    if (args.operation === 'kick') {
      const active = JSON.parse(localStorage.getItem(activeKey)).filter(ticket => ticket !== args.options.ticket);
      localStorage.setItem(activeKey, JSON.stringify(active));
      const channel = new BroadcastChannel(room);
      channel.postMessage({ role: 'host', message: { from: 'host', to: args.options.ticket, type: 'kicked' } });
      channel.close();
    }
    return { status: 'ok', invite: localStorage.getItem(inviteKey), active: JSON.parse(localStorage.getItem(activeKey)), ...settings };
  }
}

export function signaling(client, id, receive, onStatus, role, ticket) {
  const channel = new BroadcastChannel(id);
  let ready = true;
  let epoch;
  channel.onmessage = ({ data }) => {
    if (data.role === role) return;
    const message = data.message;
    if (role === 'host') receive(message);
    else if (message.to === '*') receive(message);
    else if (message.to === ticket && (message.type === 'kicked' || message.epoch === epoch)) receive({ ...message, to: epoch });
  };
  const joined = Promise.resolve().then(() => onStatus(true));
  return {
    get ready() { return ready; },
    joined,
    async send(message) {
      if (!ready) return;
      if (role === 'viewer' && message.type === 'hello') epoch = message.from;
      channel.postMessage({ role, message: role === 'viewer' ? { ...message, from: ticket, epoch: message.from } : message });
    },
    async close() { ready = false; channel.close(); },
  };
}
