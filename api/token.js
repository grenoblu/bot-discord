// Exchange authorization_code -> access_token untuk Discord Activity.
// Dipanggil frontend activity lewat /.proxy/api/token.
// Env di Vercel: DISCORD_CLIENT_ID (atau CLIENT_ID), DISCORD_CLIENT_SECRET.

function jsonBody(req) {
  if (!req.body) return {};
  if (typeof req.body === 'string') {
    try { return JSON.parse(req.body); } catch { return {}; }
  }
  return req.body;
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'method not allowed' });

  const { code, redirect_uri: redirectUri } = jsonBody(req);
  if (!code) return res.status(400).json({ error: 'code required' });

  const clientId = process.env.DISCORD_CLIENT_ID || process.env.CLIENT_ID;
  const clientSecret = process.env.DISCORD_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    return res.status(500).json({ error: 'server env incomplete: DISCORD_CLIENT_ID / DISCORD_CLIENT_SECRET belum diset di Vercel' });
  }

  const response = await fetch('https://discord.com/api/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: 'authorization_code',
      code,
      // Wajib sama persis dengan redirect_uri saat authorize.
      ...(typeof redirectUri === 'string' && redirectUri ? { redirect_uri: redirectUri } : {}),
    }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.access_token) {
    console.error('token exchange gagal:', response.status, JSON.stringify(data).slice(0, 200));
    return res.status(502).json({ error: 'token exchange failed' });
  }
  return res.status(200).json({ access_token: data.access_token });
}
