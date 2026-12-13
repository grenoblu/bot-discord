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
//   kecocokan. Lambat: terukur 12–28 detik -> caller wajib deferReply.
// - /detail?url=...: URL lk21.de/<slug> selalu 502 ("masih berupa
//   redirect") karena rantai lk21.de -> tv13 -> /nontondrama?page=.
//   Mengganti host ke dramamu.lk21.de/<slug> terbukti 200 untuk movie
//   DAN series. Urutan coba: dramamu dulu, lalu URL asli, terakhir
//   caller memakai metadata listing (tanpa mengarang detail).
// - Field detail hanya diambil yang informatif (sinopsis, genre, dst).
//   `servers` dan URL episode DIBUANG: katalog ini bukan konten berizin
//   distribusi, jadi tidak ada streaming yang diintegrasikan dari sini.

const DEFAULT_BASE = 'https://restapi-base.vercel.app/api/lk21';
const LATEST_TIMEOUT_MS = 20000;
const SEARCH_TIMEOUT_MS = 60000;
const DETAIL_TIMEOUT_MS = 25000;

export function lk21Base() {
  return process.env.LK21_API_BASE?.replace(/\/+$/, '') || DEFAULT_BASE;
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

// Detail: allowlist field informatif saja. `servers` + URL episode tidak
// pernah diteruskan (konten tidak berizin untuk streaming).
export function normalizeDetail(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const genre = Array.isArray(raw.genre)
    ? raw.genre.map(str).filter(Boolean)
    : (str(raw.genre) ? [str(raw.genre)] : []);
  const cast = Array.isArray(raw.cast)
    ? raw.cast.map(str).filter(Boolean).join(', ') || null
    : str(raw.cast);
  const episodes = Array.isArray(raw.episodes)
    ? raw.episodes
      .map((e) => ({ title: str(typeof e === 'string' ? e : e?.title) || 'Episode' }))
      .filter((e) => e.title)
    : [];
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
  };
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
}

export async function searchLk21({ q, page = 1, type = 'all', limit = 8 } = {}) {
  const query = str(q);
  if (!query) {
    throw new Lk21Error('Kata kunci pencarian wajib diisi.', { code: 'VALIDATION' });
  }
  const normType = normalizeTypeSearch(type);
  const normPage = clampPage(page);
  const normLimit = clampLimit(limit);
  const { status, data } = await fetchApi(
    `/search?q=${encodeURIComponent(query)}&page=${normPage}&type=${normType}&limit=${normLimit}`,
    SEARCH_TIMEOUT_MS,
  );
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

// Ambil detail lewat /detail?url=. Mencoba host dramamu dulu (terbukti
// tidak redirect), lalu URL asli apa adanya. Gagal semua -> Lk21Error
// DETAIL_UNAVAILABLE; caller menampilkan metadata listing yang apa
// adanya dari API (tidak mengarang sinopsis/episode).
export async function getDetail(rawUrl) {
  const url = httpUrl(rawUrl);
  if (!url) throw new Lk21Error('URL katalog tidak valid.', { code: 'VALIDATION' });
  const slug = slugOf(url);
  const candidates = [...new Set([
    slug ? `https://dramamu.lk21.de/${slug}` : null,
    url,
  ].filter(Boolean))];

  let lastError = null;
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
      if (detail) return detail;
    }
    lastError = new Lk21Error(apiMessageOf(out.status, out.data), {
      code: 'DETAIL_UNAVAILABLE',
      status: out.status,
      apiMessage: str(out.data?.message),
    });
  }
  throw lastError ?? new Lk21Error('Detail tidak tersedia dari API.', { code: 'DETAIL_UNAVAILABLE' });
}
