// State sinkronisasi nobar per room (room = channelId dari SDK / bot).
// GET  ?room=xxx  -> { state: {videoUrl, fallbackUrl, writerId, playing, position, expectedPosition, updatedAt} | null }
// POST {room, videoUrl, fallbackUrl?, writerId?, playing, position} -> simpan state terakhir (last-writer-wins)
// GET  ?room=xxx&comments=1&after=<seq> -> { comments: [{seq,id,name,text,writerId,ts}] } (seq > after)
// POST {room, action:'comment', name, text, cid, writerId, authorId?} -> tambah komentar room (maks 100 terakhir)
// fallbackUrl (opsional): URL playlist /play LK21 yang dipakai player
// Activity sebagai cadangan bila playlist utama (proxy_hls) gagal.
// Client lama yang tidak mengirimnya tidak mengosongkan nilai lama.
// writerId (opsional): id client pemposting — dipakai frontend untuk
// pemilihan leader (hanya leader yang memposting posisi berkala).
// Komentar: disimpan in-memory per room seperti state (maks 100/room,
// seq naik per room). cid = id client unik untuk dedupe optimistic UI.
//
// CATATAN: state disimpan di memory module-scope. Di Vercel serverless ini
// bertahan selama instance function hangat; cold start bisa mengosongkan
// state (peserta cukup set ulang video). Cukup untuk nobar personal.

const rooms = new Map();
const commentsByRoom = new Map();
const commentSeqByRoom = new Map();
const TTL_MS = 6 * 60 * 60 * 1000;
const COMMENTS_MAX = 100;

function prune() {
  const now = Date.now();
  for (const [room, s] of rooms) {
    if (now - s.updatedAt > TTL_MS) rooms.delete(room);
  }
  for (const [room, list] of commentsByRoom) {
    const fresh = list.filter((c) => now - c.ts <= TTL_MS);
    if (fresh.length) commentsByRoom.set(room, fresh);
    else { commentsByRoom.delete(room); commentSeqByRoom.delete(room); }
  }
}

function cleanCommentName(v) {
  if (typeof v !== 'string') return 'Anon';
  const t = v.replace(/[<>\r\n]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
  return t || 'Anon';
}

function cleanCommentText(v) {
  if (typeof v !== 'string') return null;
  const t = v.replace(/\s+/g, ' ').trim().slice(0, 300);
  return t || null;
}

function cleanSnowflake(v) {
  return typeof v === 'string' && /^\d{5,25}$/.test(v) ? v : null;
}

// Hash avatar Discord: 32 hex (statis) atau a_<32hex> (animasi).
function cleanAvatarHash(v) {
  return typeof v === 'string' && /^(a_)?[a-f0-9]{32}$/i.test(v) ? v : null;
}

function listComments(room, after = 0) {
  const list = commentsByRoom.get(room) ?? [];
  return list.filter((c) => c.seq > after);
}

function cleanRoom(v) {
  return typeof v === 'string' && v.length > 0 && v.length <= 128 ? v : null;
}

function cleanUrl(v) {
  if (typeof v !== 'string' || v.length === 0 || v.length > 2048) return null;
  try {
    const u = new URL(v);
    return u.protocol === 'http:' || u.protocol === 'https:' ? v : null;
  } catch {
    return null;
  }
}

// Judul tontonan sesi (opsional, dari bot saat sesi LK21 dibuat/dihentikan).
// Hanya label tampilan — playback tetap memakai videoUrl seperti biasa.
function cleanWriterId(v) {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return /^[A-Za-z0-9_-]{1,64}$/.test(t) ? t : null;
}

function cleanTitle(v) {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t ? t.slice(0, 120) : null;
}

function jsonBody(req) {
  if (!req.body) return {};
  if (typeof req.body === 'string') {
    try { return JSON.parse(req.body); } catch { return {}; }
  }
  return req.body;
}

export default function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(204).end();

  prune();

  if (req.method === 'GET') {
    const params = new URL(req.url, 'http://localhost').searchParams;
    const room = cleanRoom(params.get('room'));
    if (!room) return res.status(400).json({ error: 'room required' });
    if (params.get('comments') === '1') {
      const after = Math.max(0, Math.floor(Number(params.get('after')) || 0));
      return res.status(200).json({ comments: listComments(room, after) });
    }
    // Komentar terakhir ikut di respons state biasa: poll state adalah
    // jalur yang terbukti jalan di semua client (termasuk lewat proxy
    // Discord), jadi komentar menumpang di sana — dedupe per cid di client.
    const recentComments = listComments(room, 0).slice(-30);
    const s = rooms.get(room);
    if (!s) return res.status(200).json({ state: null, comments: recentComments });
    // Ekstrapolasi posisi dibatasi 20 detik: bila writer hilang, posisi
    // harapan tidak lari maju tanpa batas ("maju sendiri").
    const elapsedSec = s.playing ? Math.min((Date.now() - s.updatedAt) / 1000, 20) : 0;
    const expectedPosition = s.position + elapsedSec;
    return res.status(200).json({ state: { ...s, expectedPosition }, comments: recentComments });
  }

  if (req.method === 'POST') {
    const body = jsonBody(req);
    const room = cleanRoom(body.room);
    if (body.action === 'comment') {
      const text = cleanCommentText(body.text);
      if (!room || !text) return res.status(400).json({ error: 'room & text required' });
      const seq = (commentSeqByRoom.get(room) ?? 0) + 1;
      commentSeqByRoom.set(room, seq);
      const comment = {
        seq,
        id: cleanWriterId(body.cid) ?? `c${seq}`,
        name: cleanCommentName(body.name),
        text,
        writerId: cleanWriterId(body.writerId),
        authorId: cleanSnowflake(body.authorId),
        avatarHash: cleanAvatarHash(body.avatar),
        ts: Date.now(),
      };
      const list = commentsByRoom.get(room) ?? [];
      list.push(comment);
      if (list.length > COMMENTS_MAX) list.splice(0, list.length - COMMENTS_MAX);
      commentsByRoom.set(room, list);
      return res.status(200).json({ ok: true, comment });
    }
    const stopped = body.stopped === true;
    let videoUrl = cleanUrl(body.videoUrl);
    if (videoUrl === null) {
      // videoUrl '' eksplisit = kosongkan sesi (dipakai /nobar tanpa hasil/query)
      if (body.videoUrl === '') videoUrl = '';
      else if (stopped) videoUrl = rooms.get(room)?.videoUrl ?? '';
    }
    if (!room || videoUrl === null) return res.status(400).json({ error: 'room & videoUrl valid required' });
    const position = Number.isFinite(Number(body.position)) ? Math.max(0, Number(body.position)) : 0;
    // Title tidak dikirim semua client: pertahankan judul sesi terakhir.
    const title = body.title === undefined ? (rooms.get(room)?.title ?? null) : cleanTitle(body.title);
    // fallbackUrl mengikuti aturan yang sama: undefined = pertahankan,
    // '' = kosongkan eksplisit, selain itu wajib http(s) valid.
    let fallbackUrl;
    if (body.fallbackUrl === undefined) {
      fallbackUrl = rooms.get(room)?.fallbackUrl ?? '';
    } else if (body.fallbackUrl === '') {
      fallbackUrl = '';
    } else {
      fallbackUrl = cleanUrl(body.fallbackUrl);
      if (fallbackUrl === null) return res.status(400).json({ error: 'fallbackUrl invalid' });
    }
    // writerId mengikuti pola title: tidak dikirim/invalid = pertahankan.
    const writerId = body.writerId === undefined
      ? (rooms.get(room)?.writerId ?? null)
      : (cleanWriterId(body.writerId) ?? (rooms.get(room)?.writerId ?? null));
    rooms.set(room, {
      videoUrl,
      fallbackUrl,
      writerId,
      playing: stopped ? false : Boolean(body.playing),
      position,
      stopped,
      title,
      updatedAt: Date.now(),
    });
    return res.status(200).json({ ok: true });
  }

  return res.status(405).json({ error: 'method not allowed' });
}
