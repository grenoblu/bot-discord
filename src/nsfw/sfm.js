import { nsfwFetch } from './http.js';
import { containsBlocked } from './rule34.js';

export async function searchSfm(query, page = 1) {
  const response = await nsfwFetch(
    `https://restapi-base.vercel.app/api/sfm?q=${encodeURIComponent(query)}&page=${page}`,
    {
      headers: { 'User-Agent': 'CxCorps/0.1.0' },
      signal: AbortSignal.timeout(20000),
    },
  );
  if (!response.ok) throw new Error(`sfm api HTTP ${response.status}`);

  const data = await response.json().catch(() => null);
  const items = Array.isArray(data?.result) ? data.result : [];
  return items
    .map((item) => ({
      title: item.title ?? '',
      link: item.link ?? '',
      category: item.category ?? '',
      share_count: item.share_count ?? '',
      views_count: item.views_count ?? '',
      type: item.type ?? 'image/jpeg',
      video_1: item.video_1 ?? '',
      video_2: item.video_2 ?? '',
    }))
    .filter((item) => item.title && !containsBlocked(item.title) && !containsBlocked(item.category));
}

// Pool hasil buat navigasi tombol prev/next. API SFM match frasa judul apa adanya,
// jadi query nyambung seperti "hutao" bisa balik 1 hasil padahal "Hu Tao" balik 8.
// Kalau hasil query asli sedikit (<3), coba varian lain supaya tombol next ada isinya:
//  1. varian spasi buat query satu kata (split di tengah, lalu melebar)
//  2. kategori dari hasil pertama (mis. "Genshin Impact")
// Urutan hasil asli tetap di depan; hasil tambahan di-append & di-dedupe.
export async function searchSfmExpanded(query) {
  return collectPool(query, await searchSfm(query));
}

// Isi pool dari hasil halaman pertama yang sudah diambil (tanpa fetch ulang query asli).
export async function collectPool(query, primary) {
  const pool = [...primary];
  if (pool.length >= 3) return pool;

  const seen = new Set(pool.map((item) => item.link || item.video_1 || item.title));
  const candidates = [];
  const token = query.trim();
  if (token.length >= 4 && !token.includes(' ')) {
    const mid = Math.floor(token.length / 2);
    const splits = [...Array(token.length - 3).keys()].map((i) => i + 2).sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid));
    for (const i of splits) candidates.push(`${token.slice(0, i)} ${token.slice(i)}`);
  }
  const category = pool[0]?.category?.split(',')[0]?.trim();
  if (category && category.toLowerCase() !== token.toLowerCase()) candidates.push(category);

  for (const candidate of candidates.slice(0, 4)) {
    if (pool.length >= 8) break;
    const extra = await searchSfm(candidate).catch(() => []);
    for (const item of extra) {
      const key = item.link || item.video_1 || item.title;
      if (!seen.has(key)) {
        seen.add(key);
        pool.push(item);
      }
    }
  }
  return pool;
}

// video_1/video_2 dari API adalah URL proxy REST API yang redirect ke file asli.
// Discord tidak menampilkan preview dari URL proxy itu, jadi untuk preview embed
// pakai URL aslinya (hasil decode parameter ?url=). Link yang ditampilkan ke user
// tetap link REST API apa adanya.
export function directMediaUrl(item) {
  const raw = item.video_1 || item.video_2 || '';
  try {
    return new URL(raw).searchParams.get('url') || raw;
  } catch {
    return raw;
  }
}
