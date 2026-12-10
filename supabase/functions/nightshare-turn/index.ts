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

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'POST') return reply({ error: 'method' }, 405);
  try {
    const auth = request.headers.get('Authorization');
    if (!auth?.startsWith('Bearer ')) return reply({ error: 'unauthorized' }, 401);
    const { room, role } = await request.json();
    if (typeof room !== 'string' || !uuid.test(room) || !['host', 'viewer'].includes(role)) return reply({ error: 'invalid' }, 400);
    const url = Deno.env.get('SUPABASE_URL');
    const apiKey = Deno.env.get('SUPABASE_ANON_KEY') || request.headers.get('apikey');
    const turnId = Deno.env.get('TURN_KEY_ID');
    const turnSecret = Deno.env.get('TURN_KEY_API_TOKEN');
    if (!url || !apiKey || !turnId || !turnSecret) return reply({ error: 'unavailable' }, 503);
    const callerHeaders = { Authorization: auth, apikey: apiKey, 'Content-Type': 'application/json' };
    const user = await fetch(url + '/auth/v1/user', { headers: callerHeaders, signal: AbortSignal.timeout(4000) });
    if (!user.ok) return reply({ error: 'unauthorized' }, 401);
    const method = role === 'host' ? 'flux_manage' : 'flux_access';
    const args = role === 'host' ? { room_id: room, operation: 'status' } : { resume_room: room };
    const access = await fetch(url + '/rest/v1/rpc/' + method, {
      method: 'POST', headers: callerHeaders, body: JSON.stringify(args), signal: AbortSignal.timeout(4000),
    });
    if (!access.ok || (await access.json()).status !== 'ok') return reply({ error: 'forbidden' }, 403);
    const provider = await fetch('https://rtc.live.cloudflare.com/v1/turn/keys/' + encodeURIComponent(turnId) + '/credentials/generate-ice-servers', {
      method: 'POST', headers: { Authorization: 'Bearer ' + turnSecret, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ttl: 86400 }), signal: AbortSignal.timeout(5000),
    });
    if (!provider.ok) return reply({ error: 'unavailable' }, 502);
    const result = await provider.json();
    if (!Array.isArray(result.iceServers)) return reply({ error: 'unavailable' }, 502);
    return reply({ iceServers: result.iceServers });
  } catch {
    return reply({ error: 'unavailable' }, 503);
  }
});
