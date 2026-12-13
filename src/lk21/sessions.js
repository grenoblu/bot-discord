// Registry sesi nobar di sisi bot — satu sesi per voice channel per guild,
// jadi banyak sesi bisa jalan bersamaan di voice channel berbeda tanpa
// saling mengganggu (kunci: guildId + voiceChannelId).
//
// Catatan scope: registry ini hidup di memory proses bot (sama seperti
// state Activity di Vercel). Restart bot = sesi tercatat hilang, tapi
// room Activity di backend tetap bisa dikontrol lewat /nobarstop lama.
import { randomUUID } from 'node:crypto';

export const SessionStatus = {
  LOBBY: 'lobby', // tercatat, layar Activity belum dibuka
  LIVE: 'live', // Activity sudah di-launch
  STOPPED: 'stopped',
};

const TTL_MS = 6 * 60 * 60 * 1000;
const byId = new Map();
const byKey = new Map();

function prune() {
  const now = Date.now();
  for (const [id, s] of byId) {
    if (now - s.startedAt > TTL_MS) {
      byId.delete(id);
      if (byKey.get(s.key) === s) byKey.delete(s.key);
    }
  }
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
}) {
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
    startedAt: Date.now(),
    stoppedAt: null,
    status: SessionStatus.LOBBY,
    activityInstanceId: null,
    rooms: [],
  };
  byId.set(session.id, session);
  byKey.set(key, session);
  return { session, conflict: false };
}

export function getSessionById(id) {
  prune();
  return byId.get(id) ?? null;
}

export function findSession({ guildId, voiceChannelId = null, textChannelId = null } = {}) {
  prune();
  if (!guildId) return null;
  if (voiceChannelId) {
    const hit = byKey.get(keyFor(guildId, voiceChannelId, null));
    if (hit) return hit;
  }
  if (textChannelId) {
    for (const s of byId.values()) {
      if (s.guildId === guildId && s.textChannelId === textChannelId) return s;
    }
  }
  return null;
}

export function listSessions(guildId, { includeStopped = false } = {}) {
  prune();
  return [...byId.values()]
    .filter((s) => s.guildId === guildId && (includeStopped || s.status !== SessionStatus.STOPPED))
    .sort((a, b) => a.startedAt - b.startedAt);
}

export function addRooms(session, rooms) {
  session.rooms = [...new Set([...session.rooms, ...(rooms ?? [])].filter(Boolean))];
}

export function markLive(session, { instanceId = null, rooms = [] } = {}) {
  if (instanceId) session.activityInstanceId = instanceId;
  addRooms(session, rooms);
  if (session.status !== SessionStatus.STOPPED) session.status = SessionStatus.LIVE;
}

export function stopSession(session) {
  if (!session || session.status === SessionStatus.STOPPED) return session;
  session.status = SessionStatus.STOPPED;
  session.stoppedAt = Date.now();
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
export function sessionRoomsFor(session, extra = []) {
  return [...new Set([
    session?.voiceChannelId,
    session?.textChannelId,
    session?.activityInstanceId,
    ...(session?.rooms ?? []),
    session?.guildId ? `guild:${session.guildId}` : null,
    ...extra,
  ].filter(Boolean))];
}

export function activityApiBase() {
  return process.env.ACTIVITY_API_URL?.replace(/\/+$/, '') || null;
}

export async function fetchActivityState(apiBase, rooms) {
  if (!apiBase) return null;
  for (const room of rooms) {
    try {
      const res = await fetch(`${apiBase}/api/nobar?room=${encodeURIComponent(room)}`, {
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) continue;
      const data = await res.json().catch(() => null);
      if (data?.state) return data.state;
    } catch {
      // coba kandidat room berikutnya
    }
  }
  return null;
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
