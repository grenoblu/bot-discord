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

  const { code, redirect_uri: bodyRedirectUri } = jsonBody(req);
  if (!code) return res.status(400).json({ error: 'code required' });

  const clientId = process.env.DISCORD_CLIENT_ID || process.env.CLIENT_ID;
  const clientSecret = process.env.DISCORD_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    return res.status(500).json({ error: 'server env incomplete: DISCORD_CLIENT_ID / DISCORD_CLIENT_SECRET belum diset di Vercel' });
  }

  async function exchange(redirectUri) {
    const params = {
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: 'authorization_code',
      code,
    };
    if (redirectUri) params.redirect_uri = redirectUri;
    const response = await fetch('https://discord.com/api/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params),
    });
    const data = await response.json().catch(() => ({}));
    return { ok: response.ok && Boolean(data.access_token), status: response.status, data };
  }

  // Pola resmi (tutorial Discord): token exchange TANPA redirect_uri
  // untuk code dari alur RPC embedded. Sebagian client/perilaku server
  // baru tetap menuntut redirect_uri yang sama dengan yang terdaftar —
  // bila frontend mengirimnya, pakai itu dulu; bila Discord memintanya
  // secara eksplisit, ulangi sekali dengan redirect placeholder resmi.
  const preferredRedirect = typeof bodyRedirectUri === 'string' && bodyRedirectUri ? bodyRedirectUri : null;
  let attempt = await exchange(preferredRedirect ?? undefined);
  if (!attempt.ok && !preferredRedirect && /redirect_uri/i.test(attempt.data?.error_description ?? attempt.data?.message ?? '')) {
    attempt = await exchange('https://127.0.0.1');
  }
  if (!attempt.ok) {
    console.error('token exchange gagal:', attempt.status, JSON.stringify(attempt.data).slice(0, 200));
    return res.status(502).json({ error: 'token exchange failed' });
  }
  return res.status(200).json({ access_token: attempt.data.access_token });
}
