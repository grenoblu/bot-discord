// Klien REST API katalog LK21 (https://restapi-base.vercel.app/api/lk21).
// Struktur respons mengikuti API apa adanya — field yang tidak tersedia
// dibiarkan null/kosong, tidak pernah dikarang.
//
// Temuan saat probing API (disesuaikan apa adanya):
// - /latest: tanpa `type` berarti "movie"; type selain series/all dibaca
//   API sebagai movie. Halaman 1 berisi `featured` + `results` yang
//   berbeda isi (featured = seri trending), halaman berikutnya featured
//   kosong. `total` = jumlah item di halaman itu. Item yang sama bisa
//   muncul di keduanya dengan host berbeda -> dedupe per slug.
// - /search: `q` wajib (400 bila kosong), `type` tidak valid dibaca
//   sebagai "all", `limit` membatasi jumlah results, `total` = total
//   kecocokan. Lambat: terukur 8–40+ detik -> caller wajib deferReply.
//   Timeout klien 120 detik + retry sekali untuk timeout/network/5xx,
//   dan bila query asli kosong/gagal dicoba sekali varian slug-nya
//   ("spider man" -> "spider-man") karena jalur slug-probe API hanya
//   cocok slug persis.
// - /detail?url=...: host hasil terbaik TIDAK konsisten (probe ulang):
//   movie di URL lk21.de asli memberi `servers` lengkap, sedangkan host
//   dramamu.lk21.de untuk movie yang sama menjawab halaman d21.team
//   yang salah (judul "Berita Film ...", servers/episodes kosong).
//   Sebaliknya series utama + halaman episode di lk21.de menjawab 502
//   "masih berupa redirect", dan dramamu.lk21.de yang bekerja (series
//   utama: servers kosong + episodes ber-URL final tv1.*; episode:
//   servers lengkap). Karena itu getDetail mencoba URL asli dulu, lalu
//   dramamu, dan memilih hasil terbaik menurut skor servers/episodes —
//   bukan urutan host yang dipaku.
// - /stream?url=&server=: hasil {server, embed, title, poster, hls,
//   proxy_hls}. proxy_hls adalah path relatif origin API
//   (/api/lk21/hls?u=<hls>&s=<signature>) yang me-rewrite segmen ke
//   proxy yang sama; /hls menolak signature salah/kosong (403).
//   Segmen direct (duck.*.xyz/*.pict, content-type image/x-pict) tidak
//   membawa header CORS, jadi player browser wajib memakai proxy_hls
//   absolut (ACAO *, content-type video/mp2t) — bukan `hls` direct.
//   Tanpa `server` (atau server tak dikenal) API menjawab server p2p;
//   server cast/hydrax saat probe menjawab 502 ("verify HTTP 200" /
//   "Path not found") — kegagalan per-server diteruskan apa adanya.
// - /play?url=&server=: playlist m3u8 langsung (segmennya relatif ke
//   /api/lk21/hls?u=&s=... di origin API yang sama); dipakai player
//   sebagai fallback bila playlist proxy_hls gagal dimuat.
// - `servers` ({server,url}) dan URL episode {title,url} dari /detail
//   DIPERTAHANKAN di memori view/sesi (dibutuhkan /stream), tetapi
//   URL HLS + signature TIDAK pernah di-cache/ditulis ke disk sesi.

const DEFAULT_BASE = 'https://restapi-base.vercel.app/api/lk21';
const LATEST_TIMEOUT_MS = 20000;
export const SEARCH_TIMEOUT_MS = 120000;
const DETAIL_TIMEOUT_MS = 25000;
export const STREAM_TIMEOUT_MS = 20000;

// Cache singkat hasil API: halaman yang sama tidak di-fetch ulang saat user
// bolak-balik pagination / membuka detail yang sama. Error tidak di-cache.
const CACHE_TTL_MS = 2 * 60 * 1000;
const CACHE_MAX = 50;
const cache = new Map();

export function clearApiCache() {
  cache.clear();
}

async function cached(key, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.value;
  const promise = fn();
  cache.set(key, { at: Date.now(), value: promise });
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  try {
    return await promise;
  } catch (error) {
    if (cache.get(key)?.value === promise) cache.delete(key);
    throw error;
  }
}

export function lk21Base() {
  return process.env.LK21_API_BASE?.replace(/\/+$/, '') || DEFAULT_BASE;
}

// Origin domain kita sendiri (Vercel) tempat proxy /api/lk21/hls + /play
// tinggal. Playlist/segmen yang di-seed ke player memakai origin ini,
// BUKAN origin upstream: sebagian perangkat peserta tidak bisa menjangkau
// host upstream sama sekali dari jaringannya (terlihat sebagai
// manifestLoadError), sedangkan domain ini terbukti bisa (state room jalan).
const DEFAULT_ACTIVITY_ORIGIN = 'https://bot-discord-rosy-zeta.vercel.app';
export function activityOrigin() {
  return process.env.ACTIVITY_API_URL?.replace(/\/+$/, '') || DEFAULT_ACTIVITY_ORIGIN;
}

export class Lk21Error extends Error {
  constructor(message, { code = 'API', status = null, apiMessage = null } = {}) {
    super(message);
    this.name = 'Lk21Error';
    this.code = code;
    this.status = status;
    this.apiMessage = apiMessage;
  }
}

function str(v) {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

function httpUrl(v) {
  if (typeof v !== 'string' || !v.trim()) return null;
  try {
    const u = new URL(v.trim());
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}

function intOrNull(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

export function slugOf(url) {
  try {
    const parts = new URL(url).pathname.split('/').filter(Boolean);
    return parts.length ? decodeURIComponent(parts[parts.length - 1]) : null;
  } catch {
    return null;
  }
}

export function normalizeTypeLatest(v) {
  return v === 'series' ? 'series' : 'movie';
}

export function normalizeTypeSearch(v) {
  return ['movie', 'series', 'all'].includes(v) ? v : 'all';
}

export function clampPage(v) {
  const n = intOrNull(v);
  return n !== null && n >= 1 ? n : 1;
}

export function clampLimit(v, fallback = 8) {
  const n = intOrNull(v);
  if (n === null) return fallback;
  return Math.min(20, Math.max(1, n));
}

// Satu item katalog (bentuk sama di latest/search):
// {title, url, poster, rating, year, episodes, season, duration, quality}
export function normalizeItem(raw, sourceType = null) {
  if (!raw || typeof raw !== 'object') return null;
  const title = str(raw.title);
  if (!title) return null;
  const url = httpUrl(raw.url);
  const episodes = intOrNull(raw.episodes);
  const season = intOrNull(raw.season);
  return {
    title,
    url,
    slug: slugOf(url),
    poster: httpUrl(raw.poster),
    rating: raw.rating === null || raw.rating === undefined || raw.rating === '' ? null : String(raw.rating),
    year: raw.year === null || raw.year === undefined || raw.year === '' ? null : String(raw.year),
    episodes,
    season,
    duration: str(raw.duration),
    quality: str(raw.quality),
    // Inferensi tampilan saja dari field yang benar-benar dikirim API:
    // item dengan episode/musim diperlakukan sebagai series.
    kind: episodes !== null || season !== null ? 'series' : 'movie',
    sourceType,
  };
}

// Daftar server dari /detail: [{server, url}] — nama server unik,
// urutan API dipertahankan. URL server hanya disimpan di memori view
// (dipakai memilih parameter /stream), tidak pernah ditampilkan mentah.
export function normalizeServers(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const entry of raw) {
    const server = str(typeof entry === 'string' ? entry : entry?.server);
    const url = httpUrl(typeof entry === 'string' ? entry : entry?.url);
    if (!server || !url || seen.has(server.toLowerCase())) continue;
    seen.add(server.toLowerCase());
    out.push({ server, url });
  }
  return out;
}

// Daftar episode dari /detail: [{title, url}]. Entri berjudul
// "DOWNLOAD"/"Download" dibuang (probe: halaman episode mencampurkan
// tautan unduhan dadadidi.de di antara episode — bukan target putar).
export function normalizeEpisodes(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const entry of raw) {
    const title = str(typeof entry === 'string' ? entry : entry?.title);
    const url = httpUrl(typeof entry === 'string' ? entry : entry?.url);
    if (!title || !url) continue;
    if (/download/i.test(title)) continue;
    const key = url.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ title, url });
  }
  return out;
}

// Hasil /stream apa adanya. `proxyHls` dipertahankan sebagai path
// relatif API bila API mengirim begitu (probe menulis begitu).
export function normalizeStreamResult(raw) {
  if (!raw || typeof raw !== 'object') return null;
  let proxyHls = null;
  if (typeof raw.proxy_hls === 'string' && raw.proxy_hls.trim()) {
    const candidate = raw.proxy_hls.trim();
    if (candidate.startsWith('/') && !/\s/.test(candidate) && candidate.length <= 2048) {
      proxyHls = candidate;
    } else {
      proxyHls = httpUrl(candidate);
    }
  }
  const hls = httpUrl(raw.hls);
  if (!proxyHls && !hls) return null;
  return {
    server: str(raw.server),
    embed: httpUrl(raw.embed),
    title: str(raw.title),
    poster: httpUrl(raw.poster),
    hls,
    proxyHls,
  };
}

// URL playlist absolut yang benar-benar dimuat player:
// proxy_hls dari upstream, tapi ORIGIN-nya diganti ke domain kita sendiri
// (proxy /api/lk21/hls di api/lk21/hls.js meneruskan apa adanya) — lihat
// activityOrigin(). Path + query (u/s) dipertahankan persis. `hls` direct
// hanya dipakai bila proxy_hls tidak ada.
export function absoluteProxyHls(stream, base = lk21Base()) {
  if (!stream) return null;
  if (stream.proxyHls) {
    try {
      const resolved = new URL(stream.proxyHls, `${base.replace(/\/+$/, '')}/`);
      return `${activityOrigin()}${resolved.pathname}${resolved.search}`;
    } catch {
      return null;
    }
  }
  return stream.hls ?? null;
}

// Validasi target streaming (dipakai getStream + buildPlayUrl):
// URL wajib http(s); server bila ada hanya token pendek yang aman.
export function validateStreamTarget({ url, server } = {}) {
  const target = httpUrl(url);
  if (!target) throw new Lk21Error('URL tontonan tidak valid.', { code: 'VALIDATION' });
  let chosen = null;
  if (server !== null && server !== undefined && String(server).trim() !== '') {
    chosen = String(server).trim();
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(chosen)) {
      throw new Lk21Error('Nama server tidak valid.', { code: 'VALIDATION' });
    }
  }
  return { url: target, server: chosen };
}

// URL /play (fallback player) lewat proxy domain kita sendiri
// (api/lk21/play.js) — alasan sama seperti absoluteProxyHls. Murni
// builder — tidak memanggil API; pemuatan playlist terjadi di player.
export function buildPlayUrl({ url, server } = {}) {
  const target = validateStreamTarget({ url, server });
  return `${activityOrigin()}/api/lk21/play?url=${encodeURIComponent(target.url)}`
    + (target.server ? `&server=${encodeURIComponent(target.server)}` : '');
}

// Detail: field informatif + servers/episodes ber-URL (untuk alur
// streaming di memori). Field lain dari API dibuang.
export function normalizeDetail(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const genre = Array.isArray(raw.genre)
    ? raw.genre.map(str).filter(Boolean)
    : (str(raw.genre) ? [str(raw.genre)] : []);
  const cast = Array.isArray(raw.cast)
    ? raw.cast.map(str).filter(Boolean).join(', ') || null
    : str(raw.cast);
  const episodes = normalizeEpisodes(raw.episodes);
  const servers = normalizeServers(raw.servers);
  return {
    title: str(raw.title),
    poster: httpUrl(raw.poster),
    rating: raw.rating === null || raw.rating === undefined || raw.rating === '' ? null : String(raw.rating),
    year: raw.year === null || raw.year === undefined || raw.year === '' ? null : String(raw.year),
    synopsis: str(raw.synopsis),
    genre,
    country: str(raw.country),
    director: str(raw.director),
    cast,
    duration: str(raw.duration),
    quality: str(raw.quality),
    status: str(raw.status),
    language: str(raw.language),
    episodes,
    servers,
  };
}

// Skor kelayakan detail untuk streaming: servers (bisa langsung
// diputar) mengalahkan episodes (masih perlu satu langkah lagi).
function detailScore(detail) {
  return (detail?.servers?.length ? 2 : 0) + (detail?.episodes?.length ? 1 : 0);
}

async function fetchApi(path, timeoutMs) {
  let res;
  try {
    res = await fetch(`${lk21Base()}${path}`, {
      headers: { 'User-Agent': 'CxCorps/0.1.0' },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const timedOut = error.name === 'TimeoutError' || error.name === 'AbortError';
    throw new Lk21Error(
      timedOut ? 'API LK21 terlalu lambat merespons (timeout).' : 'Gagal menghubungi API LK21.',
      { code: timedOut ? 'TIMEOUT' : 'NETWORK' },
    );
  }
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}

function apiMessageOf(status, data) {
  return str(data?.message) || `API LK21 menjawab HTTP ${status}.`;
}

export async function getLatest({ type = 'movie', page = 1 } = {}) {
  const normType = normalizeTypeLatest(type);
  const normPage = clampPage(page);
  return cached(`latest:${normType}:${normPage}`, async () => {
    const { status, data } = await fetchApi(
      `/latest?type=${normType}&page=${normPage}`,
      LATEST_TIMEOUT_MS,
    );
    if (status !== 200 || data?.status !== true || !data?.result) {
      throw new Lk21Error(apiMessageOf(status, data), { code: 'API', status, apiMessage: str(data?.message) });
    }
    const result = data.result;
    const seen = new Set();
    const items = [];
    for (const raw of [...(result.featured ?? []), ...(result.results ?? [])]) {
      const item = normalizeItem(raw, normType);
      if (!item) continue;
      const key = (item.slug || item.url || item.title).toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      items.push(item);
    }
    return {
      type: normalizeTypeLatest(result.type || normType),
      page: intOrNull(result.page) ?? normPage,
      total: intOrNull(result.total) ?? items.length,
      items,
    };
  });
}

// Satu kali percobaan /search. Dipakai fetchSearchWithRetry di bawah.
async function fetchSearchOnce(query, { normType, normPage, normLimit }) {
  return fetchApi(
    `/search?q=${encodeURIComponent(query)}&page=${normPage}&type=${normType}&limit=${normLimit}`,
    SEARCH_TIMEOUT_MS,
  );
}

// /search itu lambat dan sesekali 5xx/timeout (terukur 8–40+ detik):
// coba sampai 2 kali untuk kegagalan timeout/network/5xx saja —
// kesalahan 4xx diteruskan apa adanya tanpa retry.
async function fetchSearchWithRetry(query, opts) {
  let lastError = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    let out;
    try {
      out = await fetchSearchOnce(query, opts);
    } catch (error) {
      lastError = error;
      if (attempt === 0 && (error.code === 'TIMEOUT' || error.code === 'NETWORK')) continue;
      throw error;
    }
    if (out.status >= 500 && attempt === 0) continue;
    return out;
  }
  throw lastError ?? new Lk21Error('API LK21 tidak menjawab.', { code: 'API' });
}

function parseSearchResult(status, data, query, { normType, normPage, normLimit }) {
  if (status !== 200 || data?.status !== true || !data?.result) {
    throw new Lk21Error(apiMessageOf(status, data), { code: 'API', status, apiMessage: str(data?.message) });
  }
  const result = data.result;
  const items = (result.results ?? []).map((raw) => normalizeItem(raw, normType)).filter(Boolean);
  return {
    query,
    type: normalizeTypeSearch(result.type || normType),
    page: intOrNull(result.page) ?? normPage,
    total: intOrNull(result.total) ?? items.length,
    limit: normLimit,
    items,
  };
}

// Bentuk slug untuk percobaan kedua: "Spider Man!" -> "spider-man".
// API search mengenal jalur slug-probe yang hanya cocok slug persis,
// jadi query alami yang kosong di percobaan pertama layak dicoba
// sekali dalam bentuk slug sebelum dinyatakan tidak ada hasil.
// URL halaman pencarian LK21 (mis. https://tv13.lk21official.cc/search?s=koe+no+katachi)
// bukan halaman judul: kalau dianggap target detail, API mengembalikan
// "Halaman Pencarian" tanpa server/episode. Helper ini mengenali path /search
// (atau query ?s=) dan mengembalikan kata kuncinya, dikosongkan bila kosong.
export function searchQueryFromUrl(rawUrl) {
  let u;
  try {
    u = new URL(rawUrl);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  const s = u.searchParams.get('s') ?? u.searchParams.get('q');
  const isSearchPath = /\/search\/?$/i.test(u.pathname);
  if (!isSearchPath && s === null) return null;
  return (s ?? '').replace(/\+/g, ' ').trim();
}

export function slugifyQuery(q) {
  return String(q ?? '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export async function searchLk21({ q, page = 1, type = 'all', limit = 8 } = {}) {
  const query = str(q);
  if (!query) {
    throw new Lk21Error('Kata kunci pencarian wajib diisi.', { code: 'VALIDATION' });
  }
  const normType = normalizeTypeSearch(type);
  const normPage = clampPage(page);
  const normLimit = clampLimit(limit);
  const opts = { normType, normPage, normLimit };
  return cached(`search:${normType}:${normPage}:${normLimit}:${query.toLowerCase()}`, async () => {
    const slug = slugifyQuery(query);
    const slugDiffers = Boolean(slug) && slug !== query.toLowerCase();
    const attempt = async (q) => {
      const out = await fetchSearchWithRetry(q, opts);
      return parseSearchResult(out.status, out.data, query, opts);
    };
    // Query asli dan varian slug dicoba PARALEL (bukan sekuensial):
    // hasil kosong/gagal dari keduanya sama-sama lambat, jadi waktu
    // tunggu pengguna = maksimumnya, bukan jumlahnya.
    const attempts = [attempt(query)];
    if (slugDiffers) attempts.push(attempt(slug));
    const settled = await Promise.allSettled(attempts);
    // Prioritas: hasil asli non-empty, lalu slug non-empty, lalu hasil
    // asli kosong apa adanya. Semua gagal -> lempar error percobaan asli.
    const fulfilled = settled.filter((s) => s.status === 'fulfilled').map((s) => s.value);
    const firstNonEmpty = fulfilled.find((p) => p.items.length);
    if (firstNonEmpty) return firstNonEmpty;
    if (fulfilled.length) return fulfilled[0];
    throw settled[0].reason;
  });
}

// Ambil detail lewat /detail?url=. Mencoba URL asli dulu, lalu host
// dramamu.lk21.de/<slug>, dan memilih hasil terbaik menurut skor
// servers/episodes (host terbaik tidak konsisten antar-judul — lihat
// catatan probe di atas). Hasil berscore 0 dari kedua kandidat tetap
// dikembalikan (metadata tampil apa adanya). Semua kandidat gagal
// -> Lk21Error DETAIL_UNAVAILABLE; caller menampilkan metadata
// listing yang apa adanya (tidak mengarang sinopsis/episode).
export async function getDetail(rawUrl) {
  const url = httpUrl(rawUrl);
  if (!url) throw new Lk21Error('URL katalog tidak valid.', { code: 'VALIDATION' });
  const slug = slugOf(url);
  const candidates = [...new Set([
    url,
    slug ? `https://dramamu.lk21.de/${slug}` : null,
  ].filter(Boolean))];

  return cached(`detail:${url}`, async () => {
    let lastError = null;
    let best = null;
    for (const candidate of candidates) {
      let out;
      try {
        out = await fetchApi(`/detail?url=${encodeURIComponent(candidate)}`, DETAIL_TIMEOUT_MS);
      } catch (error) {
        lastError = error;
        continue;
      }
      if (out.status === 200 && out.data?.status === true && out.data?.result) {
        const detail = normalizeDetail(out.data.result);
        if (detail) {
          if (!best || detailScore(detail) > detailScore(best)) best = detail;
          // Servers sudah lengkap: kandidat lain tidak menambah apa-apa.
          if (detail.servers.length) break;
          continue;
        }
      }
      lastError = new Lk21Error(apiMessageOf(out.status, out.data), {
        code: 'DETAIL_UNAVAILABLE',
        status: out.status,
        apiMessage: str(out.data?.message),
      });
    }
    if (best) return best;
    throw lastError ?? new Lk21Error('Detail tidak tersedia dari API.', { code: 'DETAIL_UNAVAILABLE' });
  });
}

// Ambil informasi stream lewat /stream?url=&server=.
// SENGAJA tidak di-cache: proxy_hls membawa signature per-URL yang
// bisa kedaluwarsa, dan pemanggilan hanya boleh terjadi saat pengguna
// benar-benar memulai sesi (handler tombol), bukan saat katalog
// dirender. Server kosong = parameter dihilangkan (API memilih
// default-nya sendiri, saat probe: p2p).
export async function getStream({ url, server } = {}) {
  const { url: target, server: chosen } = validateStreamTarget({ url, server });
  const path = `/stream?url=${encodeURIComponent(target)}`
    + (chosen ? `&server=${encodeURIComponent(chosen)}` : '');
  const { status, data } = await fetchApi(path, STREAM_TIMEOUT_MS);
  const result = data?.status === true && status === 200 ? normalizeStreamResult(data.result) : null;
  if (!result) {
    throw new Lk21Error(apiMessageOf(status, data), {
      code: 'STREAM_UNAVAILABLE',
      status,
      apiMessage: str(data?.message),
    });
  }
  return result;
}
