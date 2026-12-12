import { ProxyAgent } from 'undici';

// Fetch khusus sumber NSFW. Kalau HTTPS_PROXY/HTTP_PROXY diisi di .env,
// request lewat proxy itu (mis. VPN lokal) supaya lolos blokir ISP.
// Fetch lain di bot tidak terpengaruh.
const proxyUrl = process.env.HTTPS_PROXY || process.env.HTTP_PROXY || null;
const dispatcher = proxyUrl ? new ProxyAgent(proxyUrl) : undefined;

export function nsfwFetch(url, options = {}) {
  return fetch(url, { ...options, ...(dispatcher ? { dispatcher } : {}) });
}
