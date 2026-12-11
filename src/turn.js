// The provider secret never enters the extension or the viewer build.
export async function loadTurnServers(client, room, role) {
  if (import.meta.env?.VITE_TURN_ENABLED !== 'true') return [];
  try {
    const { data } = await client.auth.getSession();
    if (!data.session?.access_token) return [];
    const response = await fetch(new URL('/functions/v1/nightshare-turn', import.meta.env.VITE_SUPABASE_URL), {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + data.session.access_token, apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ room, role }),
      signal: AbortSignal.timeout(22000),
      cache: 'no-store',
    });
    if (!response.ok) throw new Error('TURN unavailable');
    const result = await response.json();
    if (!Array.isArray(result.iceServers)) throw new Error('Invalid TURN response');
    return result.iceServers.filter(server => server && Array.isArray(server.urls) && server.urls.every(url => typeof url === 'string' && /^(stun|turn|turns):/.test(url)));
  } catch {
    console.warn('NightShare: TURN indisponível; tentando conexão direta.');
    return [];
  }
}
