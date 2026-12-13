// Registry sesi nobar di sisi bot — satu sesi per voice channel per guild,
// jadi banyak sesi bisa jalan bersamaan di voice channel berbeda tanpa
// saling mengganggu (kunci: guildId + voiceChannelId).
//
// Sesi disimpan juga ke disk (default data/nobar-sessions.json) supaya
// /nobarlist, /nobarinfo, dan /nobarstop tetap mengenali sesi setelah bot
// restart. File bisa dipindah lewat NOBAR_STATE_FILE; persistensi bisa
// dimatikan dengan NOBAR_STATE_DISABLE_PERSIST=1.
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const SessionStatus = {
  LOBBY: 'lobby', // tercatat, layar Activity belum dibuka
  LIVE: 'live', // Activity sudah di-launch
  STOPPED: 'stopped',
};

const TTL_MS = 6 * 60 * 60 * 1000;
const STOPPED_KEEP_MS = 5 * 60 * 1000;
const byId = new Map();
const byKey = new Map();
let loaded = false;

function storeFile() {
  return process.env.NOBAR_STATE_FILE || path.join(process.cwd(), 'data', 'nobar-sessions.json');
}

function persistEnabled() {
  return process.env.NOBAR_STATE_DISABLE_PERSIST !== '1';
}

function persist() {
  if (!persistEnabled()) return;
  try {
    const file = storeFile();
    mkdirSync(path.dirname(file), { recursive: true });
    const sessions = [...byId.values()].filter((s) => s.status !== SessionStatus.STOPPED);
    writeFileSync(file, JSON.stringify({ version: 1, savedAt: Date.now(), sessions }, null, 2));
  } catch (error) {
    console.warn(`nobar: gagal menyimpan sesi ke disk (${error.message})`);
  }
}

function ensureLoaded() {
  if (loaded) return;
  loaded = true;
  if (!persistEnabled()) return;
  try {
    const file = storeFile();
    if (!existsSync(file)) return;
    const data = JSON.parse(readFileSync(file, 'utf8'));
    const now = Date.now();
    for (const s of data?.sessions ?? []) {
      if (!s?.id || !s?.guildId || !s?.key) continue;
      if (s.status === SessionStatus.STOPPED) continue;
      if (now - (Number(s.startedAt) || 0) > TTL_MS) continue;
      // Sesi lama (sebelum alur streaming) tidak punya field ini.
      s.server = s.server ?? null;
      s.sourceUrl = s.sourceUrl ?? null;
      s.episodeUrl = s.episodeUrl ?? null;
      // URL HLS/signature tidak boleh hidup di disk; buang bila ada.
      delete s.hls;
      delete s.proxyHls;
      delete s.proxy_hls;
      s.restored = true;
      byId.set(s.id, s);
      byKey.set(s.key, s);
    }
  } catch (error) {
    console.warn(`nobar: sesi tersimpan tidak bisa dibaca (${error.message})`);
  }
}

function prune() {
  const now = Date.now();
  let changed = false;
  for (const [id, s] of byId) {
    const expired = now - s.startedAt > TTL_MS;
    const stoppedOld = s.status === SessionStatus.STOPPED
      && now - (s.stoppedAt ?? s.startedAt) > STOPPED_KEEP_MS;
    if (expired || stoppedOld) {
      byId.delete(id);
      if (byKey.get(s.key) === s) byKey.delete(s.key);
      changed = true;
    }
  }
  if (changed) persist();
}

// Dipanggil sekali saat bot start: muat sesi tersimpan lalu buang yang
// sudah kedaluwarsa. Mengembalikan jumlah sesi aktif yang dipulihkan.
export function initSessionStore() {
  ensureLoaded();
  prune();
  return byId.size;
}

function keyFor(guildId, voiceChannelId, textChannelId) {
  return `${guildId}:${voiceChannelId ?? `text:${textChannelId}`}`;
}

export function createSession({
  guildId,
  voiceChannelId = null,
  textChannelId = null,
  hostId,
  title,
  kind = null,
  year = null,
  rating = null,
  poster = null,
  episodeTitle = null,
  season = null,
  // Alur streaming LK21 (diisi handler katalog saat "Mulai Nobar"):
  // nama server pilihan + URL halaman target (/stream butuh URL
  // halaman, bukan URL HLS). URL HLS/proxy_hls + signature TIDAK
  // disimpan di sesi — berumur pendek dan hanya hidup di state
  // room Activity yang di-seed sekali.
  server = null,
  sourceUrl = null,
  episodeUrl = null,
}) {
  ensureLoaded();
  prune();
  const key = keyFor(guildId, voiceChannelId, textChannelId);
  const existing = byKey.get(key);
  if (existing && existing.status !== SessionStatus.STOPPED) {
    return { session: existing, conflict: true };
  }
  const session = {
    id: randomUUID().replaceAll('-', '').slice(0, 12),
    key,
    guildId,
    voiceChannelId: voiceChannelId ?? null,
    textChannelId: textChannelId ?? null,
    hostId,
    title,
    kind,
    year,
    rating,
    poster,
    episodeTitle,
    season,
    server,
    sourceUrl,
    episodeUrl,
    startedAt: Date.now(),
    stoppedAt: null,
    status: SessionStatus.LOBBY,
    activityInstanceId: null,
    rooms: [],
  };
  byId.set(session.id, session);
  byKey.set(key, session);
  persist();
  return { session, conflict: false };
}

export function getSessionById(id) {
  ensureLoaded();
  prune();
  return byId.get(id) ?? null;
}

// Cari sesi dari referensi bebas: id persis, awalan id, atau potongan judul.
export function findSessionByRef(guildId, ref) {
  ensureLoaded();
  prune();
  const needle = String(ref ?? '').trim().toLowerCase();
  if (!guildId || !needle) return null;
  const active = listSessions(guildId);
  const exact = active.find((s) => s.id.toLowerCase() === needle);
  if (exact) return exact;
  return active.find((s) => s.id.toLowerCase().startsWith(needle))
    ?? active.find((s) => String(s.title ?? '').toLowerCase().includes(needle))
    ?? null;
}

export function findSession({ guildId, voiceChannelId = null, textChannelId = null } = {}) {
  ensureLoaded();
  prune();
  if (!guildId) return null;
  if (voiceChannelId) {
    const hit = byKey.get(keyFor(guildId, voiceChannelId, null));
    if (hit && hit.status !== SessionStatus.STOPPED) return hit;
  }
  if (textChannelId) {
    for (const s of byId.values()) {
      if (s.guildId === guildId && s.textChannelId === textChannelId
        && s.status !== SessionStatus.STOPPED) return s;
    }
  }
  return null;
}

export function listSessions(guildId, { includeStopped = false } = {}) {
  ensureLoaded();
  prune();
  return [...byId.values()]
    .filter((s) => s.guildId === guildId && (includeStopped || s.status !== SessionStatus.STOPPED))
    .sort((a, b) => a.startedAt - b.startedAt);
}

export function addRooms(session, rooms) {
  if (!session) return;
  session.rooms = [...new Set([...session.rooms, ...(rooms ?? [])].filter(Boolean))];
  persist();
}

export function markLive(session, { instanceId = null, rooms = [] } = {}) {
  if (!session) return;
  if (instanceId) session.activityInstanceId = instanceId;
  addRooms(session, rooms);
  if (session.status !== SessionStatus.STOPPED) {
    session.status = SessionStatus.LIVE;
    delete session.restored;
  }
  persist();
}

// Catat server streaming yang benar-benar menjawab dari /stream
// (API bisa jatuh ke default-nya sendiri). Hanya nama server —
// URL HLS/signature tidak ikut disimpan.
export function updateSessionStream(session, { server = null } = {}) {
  if (!session) return;
  if (server) session.server = server;
  persist();
}

export function stopSession(session) {
  if (!session || session.status === SessionStatus.STOPPED) return session;
  session.status = SessionStatus.STOPPED;
  session.stoppedAt = Date.now();
  persist();
  return session;
}

// Jumlah peserta manusia yang terdeteksi di voice channel saat ini.
// Null bila channel tidak ada di cache (jangan menebak angka).
export function countParticipants(guild, voiceChannelId) {
  if (!guild || !voiceChannelId) return null;
  const channel = guild.channels.cache.get(voiceChannelId);
  if (!channel?.members) return null;
  let count = 0;
  for (const member of channel.members.values()) {
    if (!member.user.bot) count += 1;
  }
  return count;
}

export function formatDuration(ms) {
  const total = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}j ${mm}m ${ss}d` : `${m}m ${ss}d`;
}

// Room Activity untuk sebuah sesi: voice/text/instance/guild — sama seperti
// kandidat room yang dipakai frontend Activity, ditambah yang tercatat.
// `guildFallback: false` membuang room `guild:<id>` yang dipakai bersama
// semua sesi di guild yang sama.
export function sessionRoomsFor(session, extra = [], { guildFallback = true } = {}) {
  return [...new Set([
    session?.voiceChannelId,
    session?.textChannelId,
    session?.activityInstanceId,
    ...(session?.rooms ?? []),
    guildFallback && session?.guildId ? `guild:${session.guildId}` : null,
    ...extra,
  ].filter(Boolean))];
}

// Room untuk mengontrol SATU sesi (stop/info). Fallback guild hanya ikut
// bila tidak ada sesi lain di guild yang sama, supaya sesi simultan tidak
// saling menghentikan lewat room bersama.
export function controlRoomsFor(session) {
  const guildFallback = listSessions(session?.guildId).length <= 1;
  return sessionRoomsFor(session, [], { guildFallback });
}

export function activityApiBase() {
  return process.env.ACTIVITY_API_URL?.replace(/\/+$/, '') || null;
}

// GET state dari semua kandidat room sekaligus (bukan berurutan), jadi
// total waktu tunggu tetap satu timeout walau room-nya banyak.
export async function fetchActivityState(apiBase, rooms) {
  if (!apiBase || !rooms?.length) return null;
  const attempts = rooms.map(async (room) => {
    const res = await fetch(`${apiBase}/api/nobar?room=${encodeURIComponent(room)}`, {
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    return data?.state ?? null;
  });
  const results = await Promise.allSettled(attempts);
  return results.find((r) => r.status === 'fulfilled' && r.value)?.value ?? null;
}

export async function postActivityState(apiBase, rooms, body) {
  if (!apiBase || !rooms?.length) return false;
  const results = await Promise.allSettled(rooms.map((room) => fetch(`${apiBase}/api/nobar`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ room, ...body }),
    signal: AbortSignal.timeout(8000),
  }).then((res) => {
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res;
  })));
  return results.every((r) => r.status === 'fulfilled');
}

export function sessionTitleText(session) {
  return session.episodeTitle ? `${session.title} — ${session.episodeTitle}` : session.title;
}

// Reset state in-memory untuk unit test (file di disk tidak disentuh).
export function __resetStoreForTests() {
  byId.clear();
  byKey.clear();
  loaded = false;
}
