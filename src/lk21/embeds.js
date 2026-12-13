// Embed Midnight Cinema untuk nobar LK21: gelap, minimalis, aksen amber
// selaras dengan Activity. Field hanya ditampilkan bila benar-benar ada
// dari API — tidak ada nilai yang dikarang.
import { EmbedBuilder } from 'discord.js';
import { SessionStatus, countParticipants, formatDuration } from './sessions.js';

export const COLORS = {
  amber: 0xf3b64b,
  live: 0x57d38c,
  stopped: 0xe5674f,
  idle: 0x8b919c,
};

const AUTHOR = 'CX NOBAR · MIDNIGHT CINEMA';
const FOOTER = 'Cx Nobar · Midnight Cinema';

export function truncate(value, max) {
  const s = String(value ?? '');
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

export function fmtClock(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${m}:${ss}`;
}

export function kindLabel(kind) {
  return kind === 'series' ? 'Series' : 'Movie';
}

// Satu baris meta ringkas dari field yang benar-benar dikirim API.
export function metaLine(item) {
  if (!item) return '';
  const parts = [kindLabel(item.kind)];
  if (item.year) parts.push(String(item.year));
  if (item.rating) parts.push(`★ ${item.rating}`);
  if (item.quality) parts.push(item.quality);
  if (item.duration) parts.push(item.duration);
  if (item.season !== null && item.season !== undefined) parts.push(`S${item.season}`);
  if (item.episodes !== null && item.episodes !== undefined) parts.push(`${item.episodes} ep`);
  return parts.join(' · ');
}

export function catalogEmbed({ mode, type, query, apiPage, total, sliceItems, startIndex, pageItemCount }) {
  const isSearch = mode === 'search';
  const title = isSearch
    ? `Hasil untuk "${truncate(query ?? '', 120)}"`
    : type === 'series' ? 'Series Terbaru' : 'Film Terbaru';
  const lines = (sliceItems ?? []).map((item, i) => {
    const meta = metaLine(item);
    return `**${startIndex + i + 1}. ${truncate(item.title, 80)}**${meta ? `\n${meta}` : ''}`;
  });
  const embed = new EmbedBuilder()
    .setAuthor({ name: AUTHOR })
    .setTitle(truncate(title, 256))
    .setColor(COLORS.amber)
    .setDescription(lines.length ? lines.join('\n') : 'Tidak ada hasil dari API untuk halaman ini.')
    .setFooter({
      text: `${FOOTER} — Halaman API ${apiPage}`
        + (isSearch && Number.isFinite(total) ? ` · total dari API: ${total}` : '')
        + (pageItemCount ? ` · hasil ${startIndex + 1}–${startIndex + (sliceItems?.length ?? 0)} dari ${pageItemCount} item halaman ini` : ''),
    })
    .setTimestamp();
  if (sliceItems?.[0]?.poster) embed.setThumbnail(sliceItems[0].poster);
  return embed;
}

export function detailEmbed({ listing, detail, detailError, episodeTitle, server = null }) {
  const embed = new EmbedBuilder()
    .setAuthor({ name: AUTHOR })
    .setTitle(truncate(`${listing.title}${listing.year ? ` (${listing.year})` : ''}`, 256))
    .setColor(COLORS.amber)
    .setFooter({ text: `${FOOTER} · dipilih lalu distreaming dari API LK21 ke layar Activity` })
    .setTimestamp();

  const poster = detail?.poster || listing.poster;
  if (poster) embed.setImage(poster);

  if (detail?.synopsis) {
    embed.setDescription(truncate(detail.synopsis, 700));
  } else if (detailError) {
    embed.setDescription('Detail lengkap tidak tersedia dari API saat ini, jadi sinopsis tidak ditampilkan. Info di bawah hanya metadata katalog dari API.');
  } else {
    const meta = metaLine(listing);
    if (meta) embed.setDescription(meta);
  }

  const fields = [];
  const push = (name, value, inline = false) => {
    const v = value === null || value === undefined ? '' : String(value).trim();
    if (v) fields.push({ name, value: truncate(v, 1024), inline });
  };
  const rating = detail?.rating ?? listing.rating;
  if (rating) push('Rating', `★ ${rating}`, true);
  push('Tipe', kindLabel(listing.kind), true);
  if (detail?.genre?.length) push('Genre', detail.genre.join(' · '));
  push('Negara', detail?.country);
  push('Sutradara', detail?.director);
  push('Pemain', detail?.cast ? truncate(detail.cast, 200) : null);
  push('Durasi', detail?.duration ?? listing.duration, true);
  push('Kualitas', detail?.quality ?? listing.quality, true);
  push('Status', detail?.status, true);
  push('Bahasa', detail?.language, true);
  if (detail?.episodes?.length) {
    push('Episode', `${detail.episodes.length} episode terdaftar di API`, true);
  } else if (listing.episodes !== null && listing.episodes !== undefined) {
    push('Episode', `${listing.episodes} episode (dari katalog)`, true);
  }
  if (listing.season !== null && listing.season !== undefined) {
    push('Musim', `Season ${listing.season}`, true);
  }
  if (episodeTitle) push('Episode Terpilih', episodeTitle);
  if (server) push('Server Terpilih', server, true);
  if (fields.length) embed.addFields(fields);
  return embed;
}

export function syncStatusText(session, syncState) {
  if (session.status === SessionStatus.STOPPED) return 'Berhenti';
  if (session.status === SessionStatus.LOBBY) return 'Lobby — layar belum dibuka';
  if (session.restored) return 'Live · dipulihkan setelah restart bot';
  if (!syncState) return 'Live';
  if (syncState.stopped) return 'Berhenti (Activity)';
  const pos = fmtClock(syncState.expectedPosition ?? syncState.position ?? 0);
  if (!syncState.videoUrl) return 'Live · menunggu video dipilih di Activity';
  return syncState.playing ? `Live · Memutar ${pos}` : `Live · Jeda ${pos}`;
}

export function sessionEmbed(session, { guild = null, syncState = null } = {}) {
  const participants = countParticipants(guild, session.voiceChannelId);
  const endAt = session.stoppedAt ?? Date.now();
  const color = session.status === SessionStatus.STOPPED
    ? COLORS.stopped
    : session.status === SessionStatus.LIVE ? COLORS.live : COLORS.amber;

  const embed = new EmbedBuilder()
    .setAuthor({ name: AUTHOR })
    .setTitle(truncate(session.title, 256))
    .setColor(color)
    .setFooter({ text: `${FOOTER} · sesi ${session.id}` })
    .setTimestamp(session.startedAt);

  if (session.poster) embed.setThumbnail(session.poster);

  const watchLines = [];
  if (session.episodeTitle) watchLines.push(session.episodeTitle);
  const metaParts = [];
  if (session.kind) metaParts.push(kindLabel(session.kind));
  if (session.year) metaParts.push(String(session.year));
  if (session.rating) metaParts.push(`★ ${session.rating}`);
  if (metaParts.length) watchLines.push(metaParts.join(' · '));
  if (watchLines.length) embed.setDescription(watchLines.join('\n'));

  embed.addFields(
    { name: 'Host', value: `<@${session.hostId}>`, inline: true },
    {
      name: 'Voice Channel',
      value: session.voiceChannelId ? `<#${session.voiceChannelId}>` : 'belum terdeteksi (di luar voice)',
      inline: true,
    },
    {
      name: 'Peserta Terdeteksi',
      value: participants === null ? 'tidak tersedia' : `${participants} orang`,
      inline: true,
    },
    { name: 'Durasi Sesi', value: formatDuration(endAt - session.startedAt), inline: true },
    ...(session.server ? [{ name: 'Server', value: String(session.server), inline: true }] : []),
    { name: 'Status', value: syncStatusText(session, syncState), inline: true },
    { name: 'Mulai', value: `<t:${Math.floor(session.startedAt / 1000)}:R>`, inline: true },
  );
  return embed;
}

export function listEmbed(rows) {
  const lines = rows.map(({ session, participants }, i) => {
    const status = session.status === SessionStatus.LIVE
      ? (session.restored ? 'Live (dipulihkan)' : 'Live')
      : 'Lobby';
    const parts = [
      session.voiceChannelId ? `<#${session.voiceChannelId}>` : 'tanpa voice',
      `host <@${session.hostId}>`,
      status,
      formatDuration((session.stoppedAt ?? Date.now()) - session.startedAt),
      participants === null ? 'peserta: ?' : `peserta: ${participants}`,
    ];
    return `**${i + 1}. ${truncate(session.title, 70)}**\n${parts.join(' · ')} · id \`${session.id}\``;
  });
  return new EmbedBuilder()
    .setAuthor({ name: AUTHOR })
    .setTitle('Sesi Nobar Berlangsung')
    .setColor(COLORS.amber)
    .setDescription(lines.join('\n'))
    .setFooter({ text: `${FOOTER} · ${rows.length} sesi aktif · hentikan satu: /nobarstop sesi:<id>` })
    .setTimestamp();
}

export function errorEmbed(message) {
  return new EmbedBuilder()
    .setAuthor({ name: AUTHOR })
    .setTitle('Midnight Cinema')
    .setColor(COLORS.stopped)
    .setDescription(truncate(message, 1200))
    .setFooter({ text: FOOTER });
}

export function loadingEmbed(message) {
  return new EmbedBuilder()
    .setAuthor({ name: AUTHOR })
    .setTitle('Midnight Cinema')
    .setColor(COLORS.idle)
    .setDescription(truncate(message || 'Menyiapkan katalog…', 1200))
    .setFooter({ text: FOOTER });
}
