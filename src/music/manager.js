import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ffmpegPath from 'ffmpeg-static';
import { existsSync } from 'node:fs';

// ffmpeg-static (build johnvansickle) butuh AVX2 — CPU Xeon lama di beberapa
// panel hosting (mis. E5-2670 v2) crash pas decode/encode. Utamakan ffmpeg
// dari sistem bila ada; di Windows tidak ada /usr/bin/ffmpeg, fallback aman.
const ffmpegBin = ['/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg'].find((p) => existsSync(p)) ?? ffmpegPath;
console.log(`🎵 ffmpeg: ${ffmpegBin}`);
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } from 'discord.js';
import { fetchLyrics, formatTime, lyricIndexAt, parseDurationString } from './lyrics.js';
import {
  AudioPlayerStatus,
  StreamType,
  createAudioPlayer,
  createAudioResource,
  entersState,
  joinVoiceChannel,
  VoiceConnectionStatus,
} from '@discordjs/voice';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const YTDLP = path.join(__dirname, '..', '..', 'bin', process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');
const COMMON_ARGS = [
  '--no-playlist',
  '--no-warnings',
  '--no-progress',
  '--js-runtimes',
  'node',
  '--socket-timeout',
  '10',
  '--ffmpeg-location',
  path.dirname(ffmpegBin),
];

const queues = new Map();
const streamCache = new Map();
const inflightExtractions = new Map();

// Normalisasi loudness (EBU R128) sebelum encode: sumber YouTube sering
// jauh lebih pelan dari level nyaman di voice channel, yang terdengar
// "tenggelam"/kurang jelas. loudnorm menaikkan level rata-rata ke target
// dengan true-peak limiter supaya tidak clipping.
const LOUDNORM = 'loudnorm=I=-16:TP=-1.5:LRA=11';

export function getQueue(guildId) {
  let queue = queues.get(guildId);
  if (!queue) {
    const player = createAudioPlayer();
    queue = { tracks: [], player, connection: null, current: null, playing: false, paused: false, loop: false, message: null, posBase: 0, playingSince: null, lyrics: null, lyricsIndex: -1, lyricsLastEdit: 0, lyricsSig: '' };
    player.on(AudioPlayerStatus.Idle, () => {
      queue.playing = false;
      queue.paused = false;
      const current = queue.current;
      const skipped = queue._skipOnce;
      queue._skipOnce = false;

      // Gagal start dalam <3 detik (mis. ffmpeg invalid data): retry sekali lewat URL langsung
      if (!skipped && current && !current._quickRetried && Date.now() - (current._startedAt ?? 0) < 3000) {
        console.log(`⚠️ Track gagal start cepat, retry jalur langsung: ${current.title}`);
        current._quickRetried = true;
        const id = videoIdOf(current.url);
        if (id) streamCache.delete(id);
        queue._forceDirect = true;
        queue.tracks.unshift(current);
        playNext(guildId);
        return;
      }

      if (queue.loop && current && !skipped) queue.tracks.unshift(current);
      playNext(guildId);
    });
    player.on('stateChange', (oldState, newState) => {
      console.log(`🎵 Player: ${oldState.status} → ${newState.status}`);
      // Lacak posisi putar untuk sinkronisasi lirik
      if (newState.status === AudioPlayerStatus.Playing) {
        queue.playingSince = Date.now();
        if (queue._pauseAfterSeek) {
          queue._pauseAfterSeek = false;
          queue.paused = true;
          queue.player.pause();
        }
      } else if (oldState.status === AudioPlayerStatus.Playing && queue.playingSince) {
        queue.posBase += Date.now() - queue.playingSince;
        queue.playingSince = null;
      }
    });
    player.on('error', (error) => {
      console.error('❌ Audio player error:', error.message);
      const current = queue.current;
      if (current?.usedDirectUrl && !current._retried) {
        // URL langsung gagal (mis. expired): coba sekali lagi lewat pipeline yt-dlp
        current._retried = true;
        const id = videoIdOf(current.url);
        if (id) streamCache.delete(id);
        queue.playing = false;
        queue.tracks.unshift(current);
        playNext(guildId);
        return;
      }
      queue.playing = false;
      playNext(guildId);
    });
    // Interval UI: lirik per kalimat + timestamp detik berjalan (update tiap detik saat playing)
    setInterval(() => {
      if (!queue.current || !queue.message) return;
      if (queue.player.state.status !== AudioPlayerStatus.Playing) return;
      const now = Date.now();
      const position = playbackPosition(queue);
      const second = Math.floor(position / 1000);
      const hasLyrics = queue.lyrics?.lines?.length > 0;
      const idx = hasLyrics ? lyricIndexAt(queue.lyrics.lines, position) : -1;
      const secondChanged = second !== queue._lastShownSecond;
      const lineChanged = hasLyrics && idx !== queue.lyricsIndex;
      if ((secondChanged || lineChanged) && now - queue.lyricsLastEdit >= 1000) {
        queue._lastShownSecond = second;
        queue.lyricsIndex = idx;
        queue.lyricsLastEdit = now;
        refreshNowPlaying(guildId);
      }
    }, 500);

    queues.set(guildId, queue);
  }
  return queue;
}

/** Join voice channel member yang memakai command. Return channel atau null. */
export async function join(interaction) {
  const voiceChannel = interaction.member?.voice?.channel;
  if (!voiceChannel) return null;

  const queue = getQueue(interaction.guildId);

  // Sudah terhubung di channel yang sama: pakai koneksi yang ada, JANGAN re-join.
  // Re-join memicu handshake ulang ke endpoint lama yang bisa sudah tidak resolve (ENOTFOUND).
  const existing = queue.connection;
  if (existing?.joinConfig.channelId === voiceChannel.id) {
    if (existing.state.status === VoiceConnectionStatus.Ready) {
      existing.subscribe(queue.player);
      console.log(`🔊 Sudah terhubung di "${voiceChannel.name}", tidak re-join`);
      return voiceChannel;
    }
    if (existing.state.status === VoiceConnectionStatus.Connecting) {
      existing.subscribe(queue.player);
      await entersState(existing, VoiceConnectionStatus.Ready, 10_000).catch(() => {});
      if (existing.state.status === VoiceConnectionStatus.Ready) return voiceChannel;
    }
    // Signalling/connecting nyangkut: hancurkan supaya join fresh dapat endpoint baru
    console.log('🔊 Koneksi lama nyangkut, dibuat ulang');
    existing.destroy();
    queue.connection = null;
  } else if (existing) {
    // Pindah voice channel: koneksi lama WAJIB ditutup dulu. Kalau tidak,
    // dua koneksi tetap berlangganan player yang sama (audio terkirim dua
    // kali, bocor, dan bisa terdengar dobel/fase aneh).
    console.log('🔊 Pindah channel, koneksi lama ditutup');
    existing.destroy();
    queue.connection = null;
  }

  queue.connection = joinVoiceChannel({
    channelId: voiceChannel.id,
    guildId: interaction.guildId,
    adapterCreator: interaction.guild.voiceAdapterCreator,
    selfDeaf: true,
  });
  console.log(`🔊 Join voice "${voiceChannel.name}" (id ${voiceChannel.id}, guild ${interaction.guildId}) state=${queue.connection.state.status}`);
  // Subscribe sejak awal supaya pipeline audio bisa buffering selagi handshake voice berjalan
  queue.connection.subscribe(queue.player);
  queue.connection.on('stateChange', (oldState, newState) => {
    console.log(`🔊 Voice: ${oldState.status} → ${newState.status}`, newState.reason ?? '', newState.closeCode ?? '');
  });
  queue.connection.on('error', (error) => {
    console.error(`❌ Voice connection error:`, error);
  });
  const stateTimer = setInterval(() => {
    const s = queue.connection?.state;
    console.log(`🔊 state tiap 2s: ${s?.status}${s?.status === 'connecting' ? ` (ping=${s.ping?.udp ?? '?'} ws=${s.ping?.ws ?? '?'})` : ''}`);
  }, 2000);
  await entersState(queue.connection, VoiceConnectionStatus.Ready, 10_000)
    .catch((error) => {
      const s = queue.connection?.state;
      console.error(`❌ Voice tidak Ready dalam 10s: ${error.message} | status akhir: ${s?.status} ${s?.status === 'connecting' ? `udp=${s.ping?.udp} ws=${s.ping?.ws}` : ''}`);
      queue.connection?.destroy();
      queue.connection = null;
      queue.player.stop(true);
      queue.playing = false;
      throw new Error(
        'gagal join vc. cek izin view / connect / speak bot di channel itu ya',
      );
    })
    .finally(() => clearInterval(stateTimer));

  return voiceChannel;
}

const searchCache = new Map();
const WEB_KEY = 'AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8';

function findVideoRenderer(obj, depth = 0) {
  if (!obj || typeof obj !== 'object' || depth > 50) return null;
  if (obj.videoRenderer?.videoId) return obj.videoRenderer;
  for (const value of Object.values(obj)) {
    const found = findVideoRenderer(value, depth + 1);
    if (found) return found;
  }
  return null;
}

/** Search via Innertube WEB API (~1 detik, jauh lebih cepat dari spawn yt-dlp). */
async function innertubeSearch(query) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(`https://www.youtube.com/youtubei/v1/search?key=${WEB_KEY}&prettyPrint=false`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Origin: 'https://www.youtube.com',
      },
      body: JSON.stringify({
        context: { client: { clientName: 'WEB', clientVersion: '2.20241210.01.00', hl: 'en', gl: 'US' } },
        query,
      }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const renderer = findVideoRenderer(await res.json());
    if (!renderer?.videoId) throw new Error('tidak ada hasil');
    return {
      title: renderer.title?.runs?.map((r) => r.text).join('') ?? renderer.title?.simpleText ?? 'YouTube',
      url: `https://www.youtube.com/watch?v=${renderer.videoId}`,
      duration: renderer.lengthText?.simpleText ?? null,
    };
  } finally {
    clearTimeout(timer);
  }
}

/** Fallback search via yt-dlp flat-playlist. */
function flatSearch(query) {
  return new Promise((resolve, reject) => {
    const proc = spawn(YTDLP, [
      `ytsearch1:${query}`,
      '--flat-playlist',
      '--no-warnings',
      '--socket-timeout',
      '10',
      '--print',
      '%(id)s|||%(title)s|||%(duration_string)s',
    ]);

    let out = '';
    let err = '';
    proc.stdout.on('data', (d) => (out += d));
    proc.stderr.on('data', (d) => (err += d));
    proc.on('close', (code) => {
      if (code !== 0 || !out.trim()) {
        return reject(new Error(err.split('\n').filter(Boolean).pop() ?? 'Gagal mencari lagu.'));
      }
      const [id, title, duration] = out.trim().split('|||');
      resolve({ title, url: `https://www.youtube.com/watch?v=${id}`, duration });
    });
  });
}

/**
 * Cari lagu secepat mungkin:
 * - Link langsung dipakai apa adanya (tanpa resolve ulang yang lambat).
 * - Judul: Innertube WEB search dulu, fallback yt-dlp flat. Hasil di-cache 15 menit.
 */
export function resolveTrack(query) {
  const key = query.trim().toLowerCase();
  const hit = searchCache.get(key);
  if (hit && Date.now() - hit.ts < 15 * 60 * 1000) return Promise.resolve(hit.track);

  if (/^https?:\/\//i.test(query)) {
    const track = { title: 'YouTube', url: query, duration: null };
    searchCache.set(key, { track, ts: Date.now() });
    return Promise.resolve(track);
  }

  return innertubeSearch(query)
    .catch(() => flatSearch(query))
    .then((track) => {
      searchCache.set(key, { track, ts: Date.now() });
      return track;
    });
}

/** Pipeline yt-dlp → ffmpeg (opus/ogg) → Discod voice. */
function createResource(url, seekMs = 0) {
  const ytdlpArgs = [url, ...COMMON_ARGS, '-f', 'bestaudio'];
  if (seekMs > 0) ytdlpArgs.push('--download-sections', `*${seekMs / 1000}-inf`);
  ytdlpArgs.push('-o', '-');
  const ytdlp = spawn(YTDLP, ytdlpArgs);
  let ytdlpErr = '';
  ytdlp.stderr.on('data', (d) => {
    ytdlpErr = (ytdlpErr + d).slice(-2000);
  });
  const ffmpeg = spawn(ffmpegBin, [
    '-hide_banner', '-loglevel', 'error',
    '-probesize', '32768', '-analyzeduration', '0',
    '-i', 'pipe:0',
    '-vn', '-af', LOUDNORM,
    '-f', 'ogg', '-c:a', 'libopus', '-ar', '48000', '-ac', '2', '-b:a', '128k',
    'pipe:1',
  ]);

  ytdlp.stdout.pipe(ffmpeg.stdin);
  ytdlp.stdout.on('error', () => {});
  ffmpeg.stdin.on('error', () => {});
  ytdlp.on('error', () => ffmpeg.stdin.destroy());
  ytdlp.on('close', (code) => {
    if (code !== 0 && code !== null) {
      console.error(`yt-dlp gagal (code ${code}): ${ytdlpErr.split('\n').filter(Boolean).pop() ?? ''}`);
      ffmpeg.stdin.destroy();
    }
  });
  ffmpeg.stderr.on('data', (d) => console.error('ffmpeg:', d.toString().trim()));

  const resource = createAudioResource(ffmpeg.stdout, { inputType: StreamType.OggOpus });
  resource.playStream.once('close', () => {
    ytdlp.kill();
    ffmpeg.kill();
  });
  return resource;
}

export function videoIdOf(url) {
  return String(url).match(/(?:v=|youtu\.be\/|shorts\/)([\w-]{11})/)?.[1] ?? null;
}

function expiryOf(url) {
  try {
    const expire = new URL(url).searchParams.get('expire');
    if (expire) return Number(expire) * 1000 - 60_000;
  } catch {}
  return Date.now() + 3600_000;
}

/** Extract direct stream URL sekali via yt-dlp -g (tanpa download). */
function extractStreamUrl(pageUrl) {
  return new Promise((resolve, reject) => {
    const proc = spawn(YTDLP, [pageUrl, ...COMMON_ARGS, '-f', 'bestaudio', '-g']);
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      proc.kill();
      reject(new Error('extract timeout'));
    }, 25_000);
    proc.stdout.on('data', (d) => (out += d));
    proc.stderr.on('data', (d) => (err += d));
    proc.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      const url = out
        .split('\n')
        .map((s) => s.trim())
        .find((s) => /^https?:\/\//.test(s));
      if (code === 0 && url) resolve(url);
      else reject(new Error(err.split('\n').filter(Boolean).pop() ?? 'extract gagal'));
    });
  });
}

async function validateStreamUrl(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const res = await fetch(url, { signal: controller.signal, headers: { Range: 'bytes=0-0' } });
    await res.body?.cancel().catch(() => {});
    return res.status === 200 || res.status === 206;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Direct stream URL untuk sebuah track, dari cache bila ada.
 * Cache dipakai sampai parameter `expire` URL-nya mendekat; hasil extract di-dedupe per videoId.
 */
export async function getStreamUrl(track) {
  const id = videoIdOf(track.url);
  if (id) {
    const hit = streamCache.get(id);
    if (hit && Date.now() < hit.expiresAt) {
      if (Date.now() - hit.ts < 60_000 || (await validateStreamUrl(hit.url))) return hit.url;
      streamCache.delete(id);
    }
    if (inflightExtractions.has(id)) return inflightExtractions.get(id);
  }

  const task = (async () => {
    const url = await extractStreamUrl(track.url);
    if (id) streamCache.set(id, { url, expiresAt: expiryOf(url), ts: Date.now() });
    return url;
  })();
  if (id) {
    inflightExtractions.set(id, task);
    task.then(
      () => inflightExtractions.delete(id),
      () => inflightExtractions.delete(id),
    );
  }
  return task;
}

/** ffmpeg langsung dari direct stream URL (tanpa spawn yt-dlp). */
function createResourceFromUrl(url, seekMs = 0) {
  const ffmpegArgs = ['-hide_banner', '-loglevel', 'error'];
  // Sambung ulang saat HTTP stream putus sesaat: tanpa ini audio
  // berhenti/berlubang yang terdengar pecah.
  ffmpegArgs.push('-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '5');
  if (seekMs > 0) ffmpegArgs.push('-ss', String(seekMs / 1000));
  ffmpegArgs.push(
    '-probesize', '32768', '-analyzeduration', '0',
    '-i', url,
    '-vn', '-af', LOUDNORM,
    '-f', 'ogg', '-c:a', 'libopus', '-ar', '48000', '-ac', '2', '-b:a', '128k',
    'pipe:1',
  );
  const ffmpeg = spawn(ffmpegBin, ffmpegArgs);
  ffmpeg.on('error', () => {});
  ffmpeg.stderr.on('data', (d) => console.error('ffmpeg:', d.toString().trim()));
  const resource = createAudioResource(ffmpeg.stdout, { inputType: StreamType.OggOpus });
  resource.playStream.once('close', () => ffmpeg.kill());
  return resource;
}

async function startTrack(guildId, queue, track) {
  if (queue._forceDirect) {
    queue._forceDirect = false;
    try {
      const streamUrl = await getStreamUrl(track);
      track.usedDirectUrl = true;
      queue.player.play(createResourceFromUrl(streamUrl));
      prefetchNext(guildId);
      return;
    } catch (error) {
      console.error(`⚠️ Jalur langsung gagal (${error.message}), balik ke pipeline yt-dlp`);
    }
  }

  const id = videoIdOf(track.url);
  const hit = id ? streamCache.get(id) : null;
  if (hit && Date.now() < hit.expiresAt) {
    if (Date.now() - hit.ts < 60_000 || (await validateStreamUrl(hit.url))) {
      track.usedDirectUrl = true;
      queue.player.play(createResourceFromUrl(hit.url));
      prefetchNext(guildId);
      return;
    }
    streamCache.delete(id);
  }

  // Cache miss: pipeline yt-dlp seperti sebelumnya (terbukti jalan), cache diisi di background
  try {
    queue.player.play(createResource(track.url));
  } catch (error) {
    console.error('❌ Gagal memutar:', error.message);
    queue.playing = false;
    playNext(guildId);
    return;
  }
  getStreamUrl(track).catch(() => {});
  prefetchNext(guildId);
}

/** Mulai extract lagu berikutnya di background supaya pergantian lagu nyaris instan. */
export function prefetchNext(guildId) {
  const queue = queues.get(guildId);
  const next = queue?.tracks[0];
  if (next) getStreamUrl(next).catch(() => {});
}

/** Parse target seek dari input user: "1:30", "90", "+30", "-10". Return ms atau null. */
export function parseSeekTarget(input, queue) {
  const track = queue?.current;
  if (!track) return null;

  const totalSeconds = parseDurationString(track.duration) ?? queue.lyrics?.duration ?? null;
  const position = playbackPosition(queue);
  const raw = String(input).trim();

  const parseClock = (value) => {
    const parts = value.split(':').map(Number);
    if (parts.some((n) => Number.isNaN(n) || n < 0)) return null;
    return parts.reduce((acc, n) => acc * 60 + n, 0) * 1000;
  };

  let target;
  const relative = /^([+-])\s*(.+)$/.exec(raw);
  if (relative) {
    const delta = parseClock(relative[2]);
    if (delta === null) return null;
    target = position + (relative[1] === '-' ? -delta : delta);
  } else {
    target = parseClock(raw);
    if (target === null) return null;
  }

  target = Math.max(0, Math.round(target));
  if (totalSeconds) target = Math.min(target, Math.max(0, totalSeconds * 1000 - 1000));
  return target;
}

/** Lompat ke posisi tertentu: ganti resource audio di tengah jalan, lirik ikut direset. */
export async function seekTo(guildId, targetMs) {
  const queue = getQueue(guildId);
  const track = queue.current;
  if (!track) return false;

  const wasPaused = queue.player.state.status === AudioPlayerStatus.Paused;
  let resource;
  try {
    const streamUrl = await getStreamUrl(track);
    resource = createResourceFromUrl(streamUrl, targetMs);
    track.usedDirectUrl = true;
  } catch {
    resource = createResource(track.url, targetMs);
  }

  queue._pauseAfterSeek = wasPaused;
  queue.player.play(resource);
  queue.posBase = targetMs;
  queue.playingSince = null;
  queue.lyricsIndex = -1;
  queue.lyricsLastEdit = 0;
  queue._lastShownSecond = -1;
  refreshNowPlaying(guildId);
  return true;
}

/** Baris tombol kontrol musik. Style berubah mengikuti status pause/loop. */
export function buildMusicButtons(queue) {
  const paused = queue?.paused ?? false;
  const loop = queue?.loop ?? false;

  // Ikon custom dari SVG (diupload via scripts/upload-music-icons.mjs).
  // Kalau ID belum terisi di .env, fallback ke label teks.
  const E = {
    skip: process.env.CX_EMOJI_SKIP,
    pause: process.env.CX_EMOJI_PAUSE,
    play: process.env.CX_EMOJI_PLAY,
    loop: process.env.CX_EMOJI_LOOP,
    queue: process.env.CX_EMOJI_QUEUE,
    stop: process.env.CX_EMOJI_STOP,
    back10: process.env.CX_EMOJI_BACK10,
    fwd10: process.env.CX_EMOJI_FWD10,
    back30: process.env.CX_EMOJI_BACK30,
    fwd30: process.env.CX_EMOJI_FWD30,
  };
  const btn = (customId, label, style, emojiId) => {
    const button = new ButtonBuilder().setCustomId(customId).setStyle(style);
    if (emojiId) button.setEmoji({ id: emojiId });
    else button.setLabel(label);
    return button;
  };

  return [
    new ActionRowBuilder().addComponents(
      btn('music:skip', 'skip', ButtonStyle.Secondary, E.skip),
      btn('music:pause', paused ? 'play' : 'pause', ButtonStyle.Primary, paused ? E.play : E.pause),
      btn('music:loop', 'loop', loop ? ButtonStyle.Success : ButtonStyle.Secondary, E.loop),
      btn('music:queue', 'queue', ButtonStyle.Secondary, E.queue),
      btn('music:stop', 'stop', ButtonStyle.Danger, E.stop),
    ),
    new ActionRowBuilder().addComponents(
      btn('music:seekback30', '-30s', ButtonStyle.Secondary, E.back30),
      btn('music:seekback', '-10s', ButtonStyle.Secondary, E.back10),
      btn('music:seekfwd', '+10s', ButtonStyle.Secondary, E.fwd10),
      btn('music:seekfwd30', '+30s', ButtonStyle.Secondary, E.fwd30),
    ),
  ];
}

function playbackPosition(queue) {
  return queue.posBase + (queue.playingSince ? Date.now() - queue.playingSince : 0);
}

function progressBar(positionMs, totalSeconds) {
  const filled = Math.min(10, Math.max(0, Math.round((positionMs / 1000 / totalSeconds) * 10)));
  return '▰'.repeat(filled) + '▱'.repeat(10 - filled);
}

export function nowPlayingEmbed(track, queue) {
  const embed = new EmbedBuilder().setColor(0x5865f2).setURL(track.url);
  const id = videoIdOf(track.url);
  if (id) embed.setImage(`https://i.ytimg.com/vi/${id}/hqdefault.jpg`);

  const lyrics = queue?.lyrics;
  const position = queue ? playbackPosition(queue) : 0;
  const total = lyrics?.duration ?? parseDurationString(track.duration);
  if (lyrics?.lines?.length) {
    const index = lyricIndexAt(lyrics.lines, position);
    const start = Math.max(0, (index < 0 ? 0 : index) - 1);
    const windowLines = lyrics.lines
      .slice(start, start + 4)
      .map((line, i) => {
        const text = line.text.trim() || '···';
        return start + i === index ? `**${text}**` : text;
      });
    embed.setTitle(track.title.slice(0, 256));
    embed.setDescription(windowLines.join('\n'));
    embed.setFooter({
      text: total
        ? `cx corps — ${progressBar(position, total)} ${formatTime(position / 1000)} / ${formatTime(total)}`
        : `cx corps — ${formatTime(position / 1000)}`,
    });
  } else {
    embed
      .setTitle('lagi muter')
      .setDescription(
        `**${track.title}**${track.duration && track.duration !== 'NA' ? ` \`${track.duration}\`` : ''}`,
      )
      .setFooter({
        text: total
          ? `cx corps — ${progressBar(position, total)} ${formatTime(position / 1000)} / ${formatTime(total)}`
          : `cx corps — ${formatTime(position / 1000)}`,
      });
  }
  return embed;
}

/** Perbarui pesan now-playing (embed + tombol) mengikuti state queue terkini. */
export async function refreshNowPlaying(guildId) {
  const queue = queues.get(guildId);
  const message = queue?.message;
  if (!message) return;
  try {
    if (queue.current) {
      await message.edit({ embeds: [nowPlayingEmbed(queue.current, queue)], components: buildMusicButtons(queue) });
    } else {
      await message.edit({ content: 'lagunya abis, antrian kosong', embeds: [], components: [] });
    }
  } catch {
    // Pesan mungkin sudah terhapus.
  }
}

export function skipTrack(guildId) {
  const queue = getQueue(guildId);
  if (!queue.current) return false;
  queue.paused = false;
  queue._skipOnce = true;
  queue.player.stop();
  return true;
}

export function togglePause(guildId) {
  const queue = getQueue(guildId);
  if (!queue.current) return null;
  if (queue.player.state.status === AudioPlayerStatus.Paused) {
    queue.player.unpause();
    queue.paused = false;
    return 'resumed';
  }
  if (!queue.player.pause()) return null;
  queue.paused = true;
  return 'paused';
}

export function stopAll(guildId) {
  const queue = getQueue(guildId);
  queue.tracks.length = 0;
  queue.loop = false;
  queue._skipOnce = true;
  queue.paused = false;
  queue.current = null;
  queue.playing = false;
  queue.player.stop(true);
  queue.connection?.destroy();
  queue.connection = null;
  refreshNowPlaying(guildId);
}

export function playNext(guildId) {
  const queue = queues.get(guildId);
  if (!queue || queue.playing) return;

  const track = queue.tracks.shift();
  if (!track) {
    queue.current = null;
    refreshNowPlaying(guildId);
    return;
  }

  queue.current = track;
  track._startedAt = Date.now();
  queue.playing = true;
  queue.paused = false;
  queue.posBase = 0;
  queue.playingSince = null;
  queue.lyrics = null;
  queue.lyricsIndex = -1;
  queue.lyricsLastEdit = 0;
  queue.lyricsSig = '';
  queue._lastShownSecond = -1;
  queue._pauseAfterSeek = false;
  console.log(`🎵 Mulai: ${track.title}`);
  startTrack(guildId, queue, track);
  prefetchNext(guildId);
  refreshNowPlaying(guildId);

  // Ambil lirik tersinkron di background; embed diperbarui begitu dapat
  fetchLyrics(track)
    .then((result) => {
      if (result && queue.current === track) {
        queue.lyrics = result;
        queue.lyricsIndex = -1;
        refreshNowPlaying(guildId);
      }
    })
    .catch(() => {});
}
