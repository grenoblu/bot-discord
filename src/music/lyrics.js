import { videoIdOf } from './manager.js';

const cache = new Map();
const UA = 'CxCorps/0.1.0';

async function fetchJson(url, timeoutMs = 6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': UA },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function cleanTitle(title) {
  return title
    .replace(/\[(official|music|mv|hd|4k|audio)[^\]]*\]/gi, '')
    .replace(/\((official|lyric|lyrics|audio|mv|hd|4k|remaster(ed)?|visualizer|sped)[^)]*\)/gi, '')
    .replace(/official\s*(music\s*)?(video|audio)/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function parseLrc(lrc) {
  const lines = [];
  for (const rawLine of String(lrc).split('\n')) {
    const stamps = [...rawLine.matchAll(/\[(\d+):([\d.]+)\]/g)];
    if (stamps.length === 0) continue;
    const text = rawLine.replace(/\[[^\]]*\]/g, '').trim();
    for (const [, min, sec] of stamps) {
      lines.push({ time: (Number(min) * 60 + Number(sec)) * 1000, text });
    }
  }
  return lines.sort((a, b) => a.time - b.time);
}

export function parseDurationString(value) {
  if (!value || value === 'NA') return null;
  const parts = String(value).split(':').map(Number);
  if (parts.some(Number.isNaN)) return null;
  return parts.reduce((total, part) => total * 60 + part, 0);
}

export function formatTime(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(sec).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** Indeks baris lirik yang sedang aktif pada posisi (ms), atau -1 sebelum baris pertama. */
export function lyricIndexAt(lines, positionMs) {
  let index = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].time <= positionMs) index = i;
    else break;
  }
  return index;
}


/**
 * Ambil lirik tersinkron untuk track dari LRCLIB.
 * Return { lines: [{time, text}], duration } atau null kalau tidak ada.
 */
export async function fetchLyrics(track) {
  const videoId = videoIdOf(track.url);
  const cacheKey = videoId ?? track.title;
  if (cache.has(cacheKey)) return cache.get(cacheKey);

  let title = track.title;
  let artist = null;

  // Track dari link langsung judulnya generik ("YouTube"): ambil judul asli via oEmbed
  if (title === 'YouTube' && videoId) {
    const oembed = await fetchJson(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(track.url)}&format=json`,
    );
    if (oembed?.title) {
      title = oembed.title;
      artist = oembed.author_name ?? null;
    }
  }

  if (!artist) {
    const [first, ...rest] = title.split(' - ');
    if (rest.length > 0) {
      artist = first.trim();
      title = rest.join(' - ').trim();
    }
  }
  title = cleanTitle(title);

  const params = new URLSearchParams({ track_name: title });
  if (artist) params.set('artist_name', cleanTitle(artist) || artist);

  let data = await fetchJson(`https://lrclib.net/api/get?${params}`);
  if (!data?.syncedLyrics) {
    const search = await fetchJson(
      `https://lrclib.net/api/search?q=${encodeURIComponent(`${artist ? `${artist} ` : ''}${title}`)}`,
    );
    data = Array.isArray(search) ? search.find((item) => item.syncedLyrics) ?? null : null;
  }

  const result = data?.syncedLyrics
    ? { lines: parseLrc(data.syncedLyrics), duration: data.duration ?? null }
    : null;
  cache.set(cacheKey, result);
  return result;
}


