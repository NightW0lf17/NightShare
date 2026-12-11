// The gateway should verify the JWT; the Data API independently verifies the caller's room rights.
const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, x-client-info, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
  'Content-Type': 'application/json',
};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });
const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

// Account-wide TURN egress, with a conservative rolling calendar window.
// Never interpret an unavailable or malformed analytics response as zero usage.
const warningBytes = 700_000_000_000;
const stopBytes = 800_000_000_000;
const credentialTtl = 7200;

async function turnUsage(): Promise<number> {
  const account = Deno.env.get('CF_ACCOUNT_ID')?.trim();
  const token = Deno.env.get('CF_ANALYTICS_TOKEN')?.trim();
  if (!account || !/^[a-f0-9]{32}$/i.test(account) || !token) {
    console.warn('NightShare TURN: invalid analytics account ID format or empty token');
    throw new Error('analytics configuration missing');
  }
  const now = Date.now();
  const day = (ago: number) => new Date(now - ago * 86400000).toISOString().slice(0, 10);
  // Smaller, independent queries avoid wide date windows and multiple-node limits.
  // All 31 UTC dates are covered; a failed segment blocks credential issuance.
  const ranges = [[30, 24], [23, 17], [16, 10], [9, 3], [2, 0]];
  async function segment(from: number, to: number): Promise<number> {
    const query = `query { viewer { accounts(filter: { accountTag: "${account}" }) {
      callsTurnUsageAdaptiveGroups(limit: 1, orderBy: [], filter: { date_geq: "${day(from)}", date_leq: "${day(to)}" }) {
        sum { egressBytes }
      }
    } } }`;
    const response = await fetch('https://api.cloudflare.com/client/v4/graphql', {
      method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query }), signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) {
      console.warn('NightShare TURN: analytics HTTP ' + response.status);
      throw new Error('analytics HTTP failure');
    }
    const result = await response.json();
    if (result.errors?.length) {
      // Classify provider errors without logging raw messages, identifiers or tokens.
      const messages = Array.isArray(result.errors) ? result.errors.map((e: {message?: string}) => String(e?.message || '')).join(' ').toLowerCase() : '';
      const category = /auth|permission|forbidden|access|not allowed|denied/.test(messages) ? 'permission/account scope'
        : /duration|date|time range|too old|retention/.test(messages) ? 'date range/retention'
        : /field|argument|syntax|validation|order.?by|query/.test(messages) ? 'GraphQL schema/query'
        : /rate|limit|quota/.test(messages) ? 'API limit'
        : 'unclassified GraphQL error';
      console.warn('NightShare TURN: analytics error category=' + category + '; segment=' + from + '-' + to);
      throw new Error('analytics rejected');
    }
    const accounts = result?.data?.viewer?.accounts;
    if (!Array.isArray(accounts) || accounts.length !== 1) {
      console.warn('NightShare TURN: analytics account missing from response');
      throw new Error('analytics account unavailable');
    }
    const rows = accounts[0].callsTurnUsageAdaptiveGroups;
    if (!Array.isArray(rows) || rows.length > 1) throw new Error('invalid analytics');
    let total = 0;
    for (const row of rows) {
      const bytes = row?.sum?.egressBytes;
      if (!Number.isSafeInteger(bytes) || bytes < 0) {
        console.warn('NightShare TURN: invalid analytics byte total');
        throw new Error('invalid usage');
      }
      total += bytes;
    }
    return total;
  }
  const totals = await Promise.all(ranges.map(([from, to]) => segment(from, to)));
  const total = totals.reduce((sum, bytes) => sum + bytes, 0);
  if (!Number.isSafeInteger(total)) throw new Error('invalid total');
  console.info('NightShare TURN: budget check successful; egressBytes=' + total);
  return total;
}

async function reserveGrant(url: string, userId: string): Promise<boolean> {
  const newKeys = Deno.env.get('SUPABASE_SECRET_KEYS');
  const secret = newKeys ? JSON.parse(newKeys).default : undefined;
  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!secret && !legacy) throw new Error('server key unavailable');
  const adminHeaders: Record<string, string> = { apikey: secret || legacy, 'Content-Type': 'application/json' };
  if (!secret) adminHeaders.Authorization = 'Bearer ' + legacy;
  const response = await fetch(url + '/rest/v1/rpc/nightshare_turn_reserve', {
    method: 'POST', headers: adminHeaders, body: JSON.stringify({ p_user: userId }), signal: AbortSignal.timeout(3000),
  });
  if (!response.ok) { console.warn('NightShare TURN: quota RPC HTTP ' + response.status); throw new Error('quota unavailable'); }
  return (await response.json()) === true;
}

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') return reply({ error: 'method' }, 405);
  let stage = 'request';
  try {
    const auth = request.headers.get('Authorization');
    if (!auth?.startsWith('Bearer ')) return reply({ error: 'unauthorized' }, 401);
    const { room, role } = await request.json();
    if (typeof room !== 'string' || !uuid.test(room) || !['host', 'viewer'].includes(role)) return reply({ error: 'invalid' }, 400);
    const url = Deno.env.get('SUPABASE_URL');
    const apiKey = Deno.env.get('SUPABASE_ANON_KEY') || request.headers.get('apikey');
    const turnId = Deno.env.get('TURN_KEY_ID');
    const turnSecret = Deno.env.get('TURN_KEY_API_TOKEN');
    const missing = [
      !url && 'SUPABASE_URL', !apiKey && 'SUPABASE_ANON_KEY',
      !turnId?.trim() && 'TURN_KEY_ID', !turnSecret?.trim() && 'TURN_KEY_API_TOKEN',
      !Deno.env.get('CF_ACCOUNT_ID')?.trim() && 'CF_ACCOUNT_ID',
      !Deno.env.get('CF_ANALYTICS_TOKEN')?.trim() && 'CF_ANALYTICS_TOKEN',
    ].filter(Boolean);
    if (missing.length) {
      console.warn('NightShare TURN: missing configuration: ' + missing.join(', '));
      return reply({ error: 'configuration_missing' }, 503);
    }
    if (!url || !apiKey || !turnId || !turnSecret) return reply({ error: 'configuration_missing' }, 503);
    stage = 'auth';
    const callerHeaders = { Authorization: auth, apikey: apiKey, 'Content-Type': 'application/json' };
    const user = await fetch(url + '/auth/v1/user', { headers: callerHeaders, signal: AbortSignal.timeout(4000) });
    if (!user.ok) return reply({ error: 'unauthorized' }, 401);
    const identity = (await user.json()).id;
    if (typeof identity !== 'string' || !uuid.test(identity)) return reply({ error: 'unauthorized' }, 401);
    const method = role === 'host' ? 'flux_manage' : 'flux_access';
    const args = role === 'host' ? { room_id: room, operation: 'status' } : { resume_room: room };
    stage = 'room';
    const access = await fetch(url + '/rest/v1/rpc/' + method, {
      method: 'POST', headers: callerHeaders, body: JSON.stringify(args), signal: AbortSignal.timeout(4000),
    });
    if (!access.ok || (await access.json()).status !== 'ok') return reply({ error: 'forbidden' }, 403);
    if (Deno.env.get('TURN_DISABLED') === 'true') {
      console.warn('NightShare TURN: disabled by configuration');
      return reply({ error: 'turn_disabled' }, 503);
    }
    // Rate limiting is serialized in Postgres. Failed attempts consume a slot deliberately.
    if (!Deno.env.get('CF_ACCOUNT_ID') || !Deno.env.get('CF_ANALYTICS_TOKEN')) return reply({ error: 'budget_unavailable' }, 503);
    stage = 'quota';
    if (!await reserveGrant(url, identity)) return reply({ error: 'quota_exceeded' }, 429);
    let usage: number;
    try { usage = await turnUsage(); } catch {
      console.warn('NightShare TURN: budget check unavailable; refusing credentials');
      return reply({ error: 'budget_unavailable' }, 503);
    }
    if (usage >= stopBytes) {
      console.warn('NightShare TURN: preventive budget cutoff reached');
      return reply({ error: 'budget_exceeded' }, 429);
    }
    if (usage >= warningBytes) console.warn('NightShare TURN: usage above 700 GB');
    stage = 'provider';
    const provider = await fetch('https://rtc.live.cloudflare.com/v1/turn/keys/' + encodeURIComponent(turnId) + '/credentials/generate-ice-servers', {
      method: 'POST', headers: { Authorization: 'Bearer ' + turnSecret, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ttl: credentialTtl }), signal: AbortSignal.timeout(5000),
    });
    if (!provider.ok) { console.warn('NightShare TURN: provider HTTP ' + provider.status); return reply({ error: 'provider_unavailable' }, 502); }
    const result = await provider.json();
    if (!Array.isArray(result.iceServers)) return reply({ error: 'unavailable' }, 502);
    console.info('NightShare TURN: credentials issued; role=' + role);
    return reply({ iceServers: result.iceServers });
  } catch {
    console.warn('NightShare TURN: failure at ' + stage);
    return reply({ error: 'unavailable' }, 503);
  }
});
