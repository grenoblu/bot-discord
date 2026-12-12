import { nsfwFetch } from './http.js';

// Tag terlarang yang selalu diblokir dari hasil pencarian, apapun query user.
const BLOCKED_TAGS = [
  'loli', 'shota', 'lolicon', 'shotacon', 'underage', 'young',
  'child', 'children', 'toddler', 'infant', 'minor', 'teen', 'baby',
];

export function isBlockedTags(tags) {
  return String(tags)
    .toLowerCase()
    .split(/\s+/)
    .some((t) => BLOCKED_TAGS.includes(t) || t.includes('loli') || t.includes('shota') || t.startsWith('young'));
}

export function containsBlocked(text) {
  const lower = String(text).toLowerCase();
  return BLOCKED_TAGS.some((t) => lower.includes(t));
}

export async function getRule34(tags, limit = 3) {
  try {
    const query = `${tags} ${BLOCKED_TAGS.map((t) => `-${t}`).join(' ')}`.trim();
    const url = `https://api.rule34.xxx/index.php?page=dapi&s=post&q=index&json=1&tags=${encodeURIComponent(query)}&limit=${limit * 2}`;
    const response = await nsfwFetch(url, {
      headers: { 'User-Agent': 'CxCorps/0.1.0' },
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) return [];

    const data = await response.json().catch(() => []);
    if (!Array.isArray(data) || data.length === 0) return [];

    return data
      .filter((post) => !isBlockedTags(post.tags))
      .slice(0, limit)
      .map((post) => ({
        id: post.id,
        image: post.file_url,
        tags: post.tags,
        source: post.source || 'Tidak ada sumber',
        rating: post.rating,
      }));
  } catch (error) {
    console.error('Error fetching Rule34:', error.message);
    return [];
  }
}
