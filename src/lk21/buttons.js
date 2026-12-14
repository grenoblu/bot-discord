// Interaksi katalog LK21 (tombol + select menu, prefix customId `nobarlk:`).
// Alur: daftar hasil (latest/search, pagination) -> pilih judul -> detail
// -> pilih episode (series) -> pilih server -> "Mulai Nobar".
//
// /stream HANYA dipanggil dari handler "Mulai Nobar" (dan dari pilihan
// server ulang setelah gagal) — tidak pernah saat katalog/detail
// dirender, tidak ada pemanggilan otomatis. Hasilnya (proxy_hls
// absolut + fallback /play) di-seed ke room Activity milik sesi itu.
//
// Sinkronisasi playback TIDAK dilakukan Discord voice — itu tugas
// player HLS di dalam Activity (state per room di `api/nobar`,
// polling), sama seperti /nobar lama. Discord voice tidak memutar
// video sama sekali.
import { randomUUID } from 'node:crypto';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  MessageFlags,
  PermissionFlagsBits,
  StringSelectMenuBuilder,
} from 'discord.js';
import {
  absoluteProxyHls,
  buildPlayUrl,
  clampLimit,
  clampPage,
  getDetail,
  getLatest,
  getStream,
  normalizeTypeLatest,
  normalizeTypeSearch,
  searchLk21,
  searchQueryFromUrl,
} from './api.js';
import { catalogEmbed, detailEmbed, errorEmbed, loadingEmbed, metaLine, sessionEmbed, truncate } from './embeds.js';
import {
  SessionStatus,
  activityApiBase,
  createSession,
  getSessionById,
  markLive,
  postActivityState,
  sessionRoomsFor,
  sessionTitleText,
  updateSessionStream,
} from './sessions.js';
import { stopNobarSession } from './stop.js';

const VIEW_SIZE = 8;
const TOKEN_TTL_MS = 60 * 60 * 1000;

// State katalog per pesan (token di customId):
// { ownerId, guildId, mode, type, query, limit, apiPage, viewIndex,
//   pages: Map<apiPage, items[]>, total, endOfPages, detail, expiresAt }
// detail: { listing, detail|null, detailError, episodeIndex,
//   episodeDetail|null, episodeDetailError, server, sessionId, starting }
const views = new Map();

function remember(state) {
  const token = randomUUID().replaceAll('-', '').slice(0, 16);
  state.expiresAt = Date.now() + TOKEN_TTL_MS;
  views.set(token, state);
  if (views.size > 200) views.delete(views.keys().next().value);
  return token;
}

function getView(token) {
  const state = views.get(token);
  if (!state) return null;
  if (Date.now() > state.expiresAt) {
    views.delete(token);
    return null;
  }
  return state;
}

function currentItems(state) {
  return state.pages.get(state.apiPage) ?? [];
}

function canNextApi(state) {
  if (state.endOfPages) return false;
  if (state.mode === 'search' && Number.isFinite(state.total)) {
    return state.apiPage * state.limit < state.total;
  }
  // Latest tidak memberi total halaman: halaman berikut dianggap ada
  // sampai API benar-benar mengembalikan kosong (ditangani saat klik).
  return currentItems(state).length > 0;
}

async function loadPage(state, page) {
  const cached = state.pages.get(page);
  if (cached) return cached;
  const result = state.mode === 'latest'
    ? await getLatest({ type: state.type, page })
    : await searchLk21({ q: state.query, type: state.type, page, limit: state.limit });
  state.pages.set(page, result.items);
  if (Number.isFinite(result.total)) state.total = result.total;
  return result.items;
}

function userFacingError(error) {
  if (error?.code === 'TIMEOUT') {
    return 'API katalog terlalu lambat merespons (timeout). Coba lagi sebentar lagi.';
  }
  if (error?.code === 'NETWORK') {
    return 'Gagal menghubungi API katalog. Periksa koneksi lalu coba lagi.';
  }
  if (error?.apiMessage) return `API katalog menolak permintaan: ${truncate(error.apiMessage, 200)}`;
  return 'Gagal memuat katalog dari API. Coba lagi sebentar lagi.';
}

function streamErrorText(error) {
  if (error?.code === 'TIMEOUT') return 'API streaming terlalu lambat merespons (timeout).';
  if (error?.code === 'NETWORK') return 'Gagal menghubungi API streaming.';
  if (error?.code === 'STREAM_UNAVAILABLE') {
    return `Server streaming gagal${error.apiMessage ? `: ${truncate(error.apiMessage, 160)}` : ''}.`;
  }
  if (error?.apiMessage) return `API streaming menolak permintaan: ${truncate(error.apiMessage, 160)}`;
  return 'Info stream tidak berhasil diambil dari API.';
}

function renderCatalog(state, token) {
  const all = currentItems(state);
  const slice = all.slice(state.viewIndex, state.viewIndex + VIEW_SIZE);
  const embed = catalogEmbed({
    mode: state.mode,
    type: state.type,
    query: state.query,
    apiPage: state.apiPage,
    total: state.total,
    sliceItems: slice,
    startIndex: state.viewIndex,
    pageItemCount: all.length,
  });

  const components = [];
  if (state.mode === 'search') {
    const typeSelect = new StringSelectMenuBuilder()
      .setCustomId(`nobarlk:type:${token}`)
      .setPlaceholder('Ganti kategori pencarian…')
      .addOptions([
        { label: 'Semua', value: 'all', default: state.type === 'all' },
        { label: 'Film', value: 'movie', default: state.type === 'movie' },
        { label: 'Series', value: 'series', default: state.type === 'series' },
      ]);
    components.push(new ActionRowBuilder().addComponents(typeSelect));
  }
  if (slice.length) {
    const select = new StringSelectMenuBuilder()
      .setCustomId(`nobarlk:pick:${token}`)
      .setPlaceholder('Pilih judul untuk melihat detail…')
      .addOptions(slice.map((item, i) => ({
        label: truncate(item.title, 100),
        value: String(state.viewIndex + i),
        description: truncate(metaLine(item), 100) || undefined,
      })));
    components.push(new ActionRowBuilder().addComponents(select));
  }

  components.push(new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`nobarlk:vprev:${token}`)
      .setLabel('‹ Hasil')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(state.viewIndex <= 0),
    new ButtonBuilder()
      .setCustomId(`nobarlk:vnext:${token}`)
      .setLabel('Hasil ›')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(state.viewIndex + VIEW_SIZE >= all.length),
    new ButtonBuilder()
      .setCustomId(`nobarlk:pprev:${token}`)
      .setLabel(`Hal. ${state.apiPage - 1}`)
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(state.apiPage <= 1),
    new ButtonBuilder()
      .setCustomId(`nobarlk:pnext:${token}`)
      .setLabel(`Hal. ${state.apiPage + 1} ›`)
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(!canNextApi(state)),
  ));

  return { embeds: [embed], components };
}

function selectedEpisodeTitle(state) {
  const d = state.detail;
  if (!d || d.episodeIndex === null || d.episodeIndex === undefined) return null;
  return d.detail?.episodes?.[d.episodeIndex]?.title ?? null;
}

function selectedEpisode(state) {
  const d = state.detail;
  if (!d || d.episodeIndex === null || d.episodeIndex === undefined) return null;
  return d.detail?.episodes?.[d.episodeIndex] ?? null;
}

// Server yang bisa dipilih saat ini: dari detail episode terpilih
// (series), atau langsung dari detail judul (movie). Kosong berarti
// API yang memilih default-nya sendiri saat /stream dipanggil.
function availableServers(state) {
  const d = state.detail;
  if (!d) return [];
  if (selectedEpisode(state)) return d.episodeDetail?.servers ?? [];
  return d.detail?.servers ?? [];
}

// Target halaman untuk /stream + /play: URL episode terpilih untuk
// series, URL listing untuk movie / fallback tanpa detail.
function streamTargetFor(state) {
  const d = state.detail;
  const episode = selectedEpisode(state);
  return {
    targetUrl: episode?.url ?? d.listing.url,
    server: d.server ?? null,
    episode,
  };
}

function canStart(state) {
  const d = state.detail;
  if (!d?.listing || d.sessionId || d.starting) return false;
  // Series dengan daftar episode dari detail wajib memilih episode
  // dulu; series tanpa detail (fallback katalog) boleh langsung jalan.
  if (d.detail?.episodes?.length && d.episodeIndex == null) return false;
  // Bila daftar server tersedia, pengguna wajib memilih salah satu
  // sebelum /stream dipanggil.
  if (availableServers(state).length && !d.server) return false;
  return true;
}

function serverHost(url) {
  try { return new URL(url).host; } catch { return null; }
}

function serverSelectRow(state, token) {
  const servers = availableServers(state);
  if (!servers.length) return null;
  const select = new StringSelectMenuBuilder()
    .setCustomId(`nobarlk:srv:${token}`)
    .setPlaceholder(state.detail.server ? `Server: ${state.detail.server}` : 'Pilih server streaming…')
    .addOptions(servers.map((s) => ({
      label: truncate(s.server, 100),
      value: s.server,
      description: truncate(serverHost(s.url) ?? s.server, 100) || undefined,
      default: state.detail.server === s.server,
    })));
  return new ActionRowBuilder().addComponents(select);
}

function renderDetail(state, token) {
  const d = state.detail;
  const episodeTitle = selectedEpisodeTitle(state);
  const embed = detailEmbed({
    listing: d.listing,
    detail: d.detail,
    detailError: d.detailError,
    episodeTitle: episodeTitle ?? (d.episodeDetailError ? 'detail episode gagal dimuat dari API' : null),
    server: d.server,
  });

  const components = [];
  if (d.detail?.episodes?.length && !d.sessionId) {
    const select = new StringSelectMenuBuilder()
      .setCustomId(`nobarlk:ep:${token}`)
      .setPlaceholder(episodeTitle ? truncate(`Terpilih: ${episodeTitle}`, 100) : 'Pilih episode…')
      .addOptions(d.detail.episodes.map((ep, i) => ({
        label: truncate(ep.title, 100),
        value: String(i),
      })));
    components.push(new ActionRowBuilder().addComponents(select));
  }

  if (!d.sessionId) {
    const srvRow = serverSelectRow(state, token);
    if (srvRow) components.push(srvRow);
  }

  const navComponents = [
    new ButtonBuilder()
      .setCustomId(`nobarlk:back:${token}`)
      .setLabel('‹ Hasil')
      .setStyle(ButtonStyle.Secondary),
  ];
  if (d.sessionId) {
    navComponents.push(
      new ButtonBuilder()
        .setCustomId(`nobarlk:start:${token}`)
        .setLabel('Sesi Sudah Dibuat')
        .setStyle(ButtonStyle.Success)
        .setDisabled(true),
      new ButtonBuilder()
        .setCustomId(`nobarlk:stop:${token}`)
        .setLabel('Stop Sesi')
        .setStyle(ButtonStyle.Danger),
    );
  } else {
    navComponents.push(
      new ButtonBuilder()
        .setCustomId(`nobarlk:start:${token}`)
        .setLabel(episodeTitle ? 'Mulai Nobar Episode Ini' : 'Mulai Nobar')
        .setStyle(ButtonStyle.Primary)
        .setDisabled(!canStart(state)),
    );
  }
  components.push(new ActionRowBuilder().addComponents(...navComponents));

  return { embeds: [embed], components };
}

function sessionMessage(state, token, session, guild, content) {
  const stopped = session.status === SessionStatus.STOPPED;
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`nobarlk:back:${token}`)
      .setLabel('‹ Hasil')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(`nobarlk:stop:${token}`)
      .setLabel(stopped ? 'Sesi Berhenti' : 'Stop Sesi')
      .setStyle(ButtonStyle.Danger)
      .setDisabled(stopped),
  );
  return {
    ...(content ? { content } : {}),
    embeds: [sessionEmbed(session, { guild })],
    components: [row],
  };
}

async function ephemeral(interaction, content) {
  return interaction.reply({ content, flags: MessageFlags.Ephemeral }).catch(() => {});
}

async function gotoApiPage(interaction, state, token, target) {
  if (target === state.apiPage) return interaction.update(renderCatalog(state, token));
  await interaction.deferUpdate();
  let items;
  try {
    items = await loadPage(state, target);
  } catch (error) {
    console.warn(`nobarlk: muat halaman API ${target} gagal:`, error.message);
    return interaction.followUp({ content: userFacingError(error), flags: MessageFlags.Ephemeral }).catch(() => {});
  }
  if (!items.length) {
    if (target > state.apiPage) state.endOfPages = true;
    await interaction.editReply(renderCatalog(state, token));
    return interaction.followUp({
      content: 'Halaman berikutnya kosong dari API — ini halaman terakhir yang tersedia.',
      flags: MessageFlags.Ephemeral,
    }).catch(() => {});
  }
  state.apiPage = target;
  state.viewIndex = 0;
  return interaction.editReply(renderCatalog(state, token));
}

// Satu-satunya jalur pemanggilan /stream: ambil info stream untuk
// target+server pilihan pengguna saat ini, lalu seed playlist-nya ke
// room Activity milik sesi ini saja. Dipanggil sekali dari "Mulai
// Nobar" dan dari pilihan server ulang (retry) — tidak ada pemanggilan
// otomatis lain. Melempar Lk21Error bila API menolak (peserta/server
// lain tidak disentuh; retry tinggal pilih server lain).
async function resolveAndSeedStream({ state, session }) {
  const { targetUrl, server } = streamTargetFor(state);
  const stream = await getStream({ url: targetUrl, server });
  const playable = absoluteProxyHls(stream);
  if (!playable) {
    throw Object.assign(new Error('API tidak mengembalikan URL HLS yang bisa diputar.'), {
      code: 'STREAM_UNAVAILABLE',
      apiMessage: null,
    });
  }
  const actualServer = stream.server ?? server;
  updateSessionStream(session, { server: actualServer });

  const apiBase = activityApiBase();
  const rooms = sessionRoomsFor(session);
  let seeded = false;
  if (apiBase) {
    seeded = await postActivityState(apiBase, rooms, {
      videoUrl: playable,
      fallbackUrl: buildPlayUrl({ url: targetUrl, server: actualServer }),
      playing: false,
      position: 0,
      stopped: false,
      hostId: session.hostId,
      title: sessionTitleText(session),
    });
  } else {
    session.rooms = rooms;
  }
  return { stream, playable, seeded, actualServer };
}

// Kosongkan video room sesi ini (judul tetap dititipkan) — dipakai
// saat /stream gagal supaya layar Activity tidak menampilkan video
// sesi lama. Sesi lain di room lain tidak disentuh.
async function seedTitleOnly(session, extraRooms = []) {
  const apiBase = activityApiBase();
  const rooms = sessionRoomsFor(session, extraRooms);
  if (apiBase) {
    const ok = await postActivityState(apiBase, rooms, {
      videoUrl: '',
      fallbackUrl: '',
      playing: false,
      position: 0,
      stopped: false,
      hostId: session.hostId,
      title: sessionTitleText(session),
    }).catch(() => false);
    if (!ok) console.warn('nobarlk: seed judul-saja Activity gagal:', session.id);
  } else {
    session.rooms = rooms;
  }
}

// Pesan ephemeral retry dengan menu pilih server (bila server
// tersedia). Klik menu itu menjalankan retryStream di bawah.
async function ephemeralRetry(interaction, state, token, error) {
  const row = serverSelectRow(state, token);
  return interaction.followUp({
    content: `${streamErrorText(error)} Sesi tetap tercatat (tanpa video). `
      + (row
        ? 'Pilih server lain untuk mencoba lagi:'
        : 'Coba /nobarstop lalu mulai ulang dari katalog — server lain mungkin tersedia di sana.'),
    flags: MessageFlags.Ephemeral,
    ...(row ? { components: [row] } : {}),
  }).catch(() => {});
}

async function startSession(interaction, state, token) {
  const d = state.detail;
  if (!d?.listing) return ephemeral(interaction, 'Detail tontonan tidak ditemukan. Kembali ke hasil lalu pilih lagi ya.');
  if (d.sessionId) return ephemeral(interaction, 'Sesi untuk pilihan ini sudah dibuat. Lihat pesan sesi di bawahnya, atau /nobarinfo.');
  // Guard klik ganda: flag dipasang sinkron sebelum await apa pun,
  // jadi klik kedua yang berurutan tidak bisa memicu sesi/stream ganda.
  if (d.starting) return ephemeral(interaction, 'Sesi sedang dimulai — tunggu sebentar ya.');
  if (d.detail?.episodes?.length && d.episodeIndex == null) {
    return ephemeral(interaction, 'Pilih episode dulu sebelum mulai nobar.');
  }
  if (availableServers(state).length && !d.server) {
    return ephemeral(interaction, 'Pilih server streaming dulu sebelum mulai nobar.');
  }
  d.starting = true;

  const voiceChannelId = interaction.member?.voice?.channelId
    ?? (interaction.channel?.type === ChannelType.GuildVoice ? interaction.channelId : null);
  const episodeTitle = selectedEpisodeTitle(state);
  const { server, episode } = streamTargetFor(state);

  const { session, conflict } = createSession({
    guildId: interaction.guildId,
    voiceChannelId,
    textChannelId: interaction.channelId,
    hostId: interaction.user.id,
    title: d.listing.title,
    kind: d.listing.kind,
    year: d.detail?.year ?? d.listing.year,
    rating: d.detail?.rating ?? d.listing.rating,
    poster: d.detail?.poster || d.listing.poster,
    episodeTitle,
    season: d.listing.season,
    server: server ?? null,
    sourceUrl: d.listing.url,
    episodeUrl: episode?.url ?? null,
  });
  if (conflict) {
    d.starting = false;
    const where = session.voiceChannelId ? `<#${session.voiceChannelId}>` : 'channel ini';
    return ephemeral(
      interaction,
      `Di ${where} sudah ada sesi nobar "${truncate(session.title, 80)}" oleh <@${session.hostId}>. `
      + 'Hentikan dulu dengan /nobarstop sebelum mulai sesi baru.',
    );
  }
  d.sessionId = session.id;

  // launchActivity harus jadi ack interaksi itu sendiri, jadi dicoba
  // sebelum update/reply lain. Gagal -> sesi tetap tercatat (lobby) dan
  // host diarahkan membuka layar lewat /nobar di voice yang sama.
  // /stream sengaja SETELAH launch: ack interaksi tidak bisa menunggu
  // respons API streaming (batas 3 detik Discord).
  let launched = false;
  let instanceId = null;
  try {
    const res = await interaction.launchActivity({ withResponse: true });
    instanceId = res?.resource?.activityInstance?.id ?? null;
    launched = true;
  } catch (error) {
    console.warn('nobarlk: launchActivity dari tombol gagal:', error.message);
  }
  if (launched) markLive(session, { instanceId });

  let streamError = null;
  let streamResult = null;
  try {
    streamResult = await resolveAndSeedStream({ state, session });
  } catch (error) {
    streamError = error;
    console.warn(`nobarlk: /stream gagal untuk sesi ${session.id}:`, error.message);
    await seedTitleOnly(session, instanceId ? [instanceId] : []);
  }
  d.starting = false;

  const guild = interaction.guild;
  const streamNote = streamResult
    ? (streamResult.seeded
      ? `Stream siap (server ${streamResult.actualServer ?? 'default API'}) — playlist HLS sudah dikirim ke layar Activity sesi ini. Tekan play di Activity untuk mulai; sinkron berjalan dari player Activity, bukan voice.`
      : activityApiBase()
        ? 'Info stream berhasil diambil, tapi backend Activity tidak terjangkau untuk mengirimnya. Layar Activity bisa membuka /nobar di voice yang sama, lalu tempel ulang dari sana bila perlu.'
        : 'Info stream berhasil diambil, tapi ACTIVITY_API_URL belum diset sehingga tidak bisa dikirim ke layar Activity. Host bisa membuka /nobar di voice yang sama (tanpa seed otomatis).')
    : `${streamErrorText(streamError)} Sesi tetap tercatat tanpa video — layar Activity hanya menampilkan judul sesi ini.`;

  if (launched) {
    // Ack sudah dipakai launchActivity -> papan sesi dikirim sebagai followUp.
    try {
      await interaction.followUp(sessionMessage(state, token, session, guild, streamNote));
    } catch (error) {
      console.warn('nobarlk: followUp sesi gagal:', error.message);
      await interaction.followUp({
        content: 'Sesi nobar dimulai. Detail sesi: /nobarinfo',
        flags: MessageFlags.Ephemeral,
      }).catch(() => {});
    }
    if (streamError) await ephemeralRetry(interaction, state, token, streamError);
    return;
  }

  try {
    await interaction.update(sessionMessage(
      state, token, session, guild,
      'Sesi tercatat sebagai **lobby**. Layar Activity belum bisa dibuka dari tombol ini — '
      + 'host jalankan `/nobar` di voice channel yang sama untuk membuka layar nobar. '
      + streamNote,
    ));
  } catch {
    await interaction.followUp({
      content: 'Sesi nobar tercatat (lobby). Jalankan /nobar di voice channel untuk membuka layar nobar. Detail: /nobarinfo',
      flags: MessageFlags.Ephemeral,
    }).catch(() => {});
  }
  if (streamError) await ephemeralRetry(interaction, state, token, streamError);
}

// Retry setelah /stream gagal: pilihan server baru pada sesi yang
// sama memanggil /stream sekali lagi dan men-seed ulang room sesi ini.
async function retryStream(interaction, state, token) {
  const session = state.detail?.sessionId ? getSessionById(state.detail.sessionId) : null;
  if (!session || session.status === SessionStatus.STOPPED) {
    return ephemeral(interaction, 'Sesi untuk tombol ini tidak ditemukan (mungkin sudah berhenti atau kedaluwarsa).');
  }
  if (state.detail.starting) return ephemeral(interaction, 'Stream sedang diambil — tunggu sebentar ya.');
  state.detail.starting = true;
  await interaction.deferUpdate();
  try {
    const out = await resolveAndSeedStream({ state, session });
    const note = out.seeded
      ? `Stream siap (server ${out.actualServer ?? 'default API'}) — playlist HLS sudah dikirim ulang ke layar Activity sesi ini.`
      : activityApiBase()
        ? 'Info stream berhasil diambil, tapi backend Activity tidak terjangkau untuk mengirimnya.'
        : 'Info stream berhasil diambil, tapi ACTIVITY_API_URL belum diset sehingga tidak bisa dikirim ke layar Activity.';
    return interaction.editReply(sessionMessage(state, token, session, interaction.guild, note)).finally(() => {
      state.detail.starting = false;
    });
  } catch (error) {
    console.warn(`nobarlk: retry /stream sesi ${session.id} gagal:`, error.message);
    await seedTitleOnly(session);
    const row = serverSelectRow(state, token);
    return interaction.editReply({
      content: `${streamErrorText(error)} Sesi tetap tanpa video.` + (row ? ' Pilih server lain untuk mencoba lagi:' : ''),
      components: row ? [row] : [],
    }).finally(() => { state.detail.starting = false; });
  }
}

async function stopFromButton(interaction, state, token) {
  const session = state.detail?.sessionId ? getSessionById(state.detail.sessionId) : null;
  if (!session) return ephemeral(interaction, 'Sesi untuk tombol ini tidak ditemukan (mungkin sudah kedaluwarsa).');

  const isHost = interaction.user.id === session.hostId;
  const canManage = interaction.memberPermissions?.has(PermissionFlagsBits.ManageChannels);
  if (!isHost && !canManage) {
    return ephemeral(interaction, 'Hanya host sesi atau moderator yang bisa menghentikan sesi ini.');
  }

  await interaction.deferUpdate();
  const { activity } = await stopNobarSession(session);
  const note = activity === 'failed'
    ? ' State Activity gagal dikirim, tapi sesi sudah ditandai berhenti di bot.'
    : '';
  return interaction.editReply(sessionMessage(state, token, session, interaction.guild, `Sesi nobar dihentikan.${note}`));
}

export async function handleNobarInteraction(interaction) {
  const [, action, token] = interaction.customId.split(':');
  const state = getView(token);
  if (!state) {
    return ephemeral(interaction, 'Sesi penjelajahan ini sudah kedaluwarsa. Jalankan ulang /nobarlatest atau /nobarsearch ya.');
  }
  // View katalog dimiliki pemicunya; orang lain tidak bisa menggeser
  // pilihan server/episode atau memulai stream dari view ini. Stop
  // sesi dikecualikan — handlernya memeriksa host/moderator sendiri.
  if (action !== 'stop' && state.ownerId && interaction.user.id !== state.ownerId) {
    return ephemeral(interaction, 'Panel katalog ini milik yang menjalankannya. Jalankan /nobarlatest atau /nobarsearch sendiri ya.');
  }

  switch (action) {
    case 'vprev':
      state.viewIndex = Math.max(0, state.viewIndex - VIEW_SIZE);
      return interaction.update(renderCatalog(state, token));
    case 'vnext': {
      const maxStart = Math.max(0, currentItems(state).length - VIEW_SIZE);
      state.viewIndex = Math.min(maxStart, state.viewIndex + VIEW_SIZE);
      return interaction.update(renderCatalog(state, token));
    }
    case 'pprev':
      return gotoApiPage(interaction, state, token, Math.max(1, state.apiPage - 1));
    case 'pnext':
      return gotoApiPage(interaction, state, token, state.apiPage + 1);
    case 'pick': {
      const index = Number(interaction.values?.[0]);
      const listing = currentItems(state)[index];
      if (!listing) return ephemeral(interaction, 'Judul itu tidak ada di halaman ini. Muat ulang katalognya ya.');
      await interaction.deferUpdate();
      let detail = null;
      let detailError = null;
      try {
        detail = await getDetail(listing.url);
      } catch (error) {
        // 502 redirect dari API adalah kondisi yang diketahui: tampilkan
        // metadata katalog apa adanya, jangan mengarang detail.
        detailError = error.apiMessage || error.message;
        console.warn(`nobarlk: detail ${listing.slug ?? listing.title} gagal:`, detailError);
      }
      state.detail = {
        listing,
        detail,
        detailError,
        episodeIndex: null,
        episodeDetail: null,
        episodeDetailError: null,
        server: null,
        sessionId: null,
        starting: false,
      };
      return interaction.editReply(renderDetail(state, token));
    }
    case 'type': {
      const nextType = normalizeTypeSearch(interaction.values?.[0]);
      if (nextType === state.type) return interaction.update(renderCatalog(state, token));
      state.type = nextType;
      state.pages = new Map();
      state.apiPage = 1;
      state.viewIndex = 0;
      state.total = null;
      state.endOfPages = false;
      await interaction.deferUpdate();
      try {
        await loadPage(state, 1);
      } catch (error) {
        console.warn(`nobarlk: muat kategori ${nextType} gagal:`, error.message);
        return interaction.followUp({ content: userFacingError(error), flags: MessageFlags.Ephemeral }).catch(() => {});
      }
      if (!currentItems(state).length) {
        await interaction.editReply(renderCatalog(state, token));
        return interaction.followUp({
          content: `API tidak mengembalikan hasil untuk kategori ${nextType}. Coba kategori lain ya.`,
          flags: MessageFlags.Ephemeral,
        }).catch(() => {});
      }
      return interaction.editReply(renderCatalog(state, token));
    }
    case 'back':
      state.detail = null;
      return interaction.update(renderCatalog(state, token));
    case 'ep': {
      if (!state.detail) return ephemeral(interaction, 'Pilih judul dulu sebelum memilih episode.');
      if (state.detail.sessionId) return ephemeral(interaction, 'Sesi untuk pilihan ini sudah jalan — episode tidak bisa diganti dari panel ini. Hentikan sesi dengan /nobarstop untuk memilih ulang.');
      const index = Number(interaction.values?.[0]);
      const episode = state.detail.detail?.episodes?.[index];
      if (!episode) return ephemeral(interaction, 'Episode itu tidak ada di daftar ini. Muat ulang detailnya ya.');
      state.detail.episodeIndex = index;
      // Server dari episode sebelumnya tidak berlaku untuk episode ini.
      state.detail.server = null;
      state.detail.episodeDetail = null;
      state.detail.episodeDetailError = null;
      await interaction.deferUpdate();
      try {
        // Hanya /detail halaman episode (untuk daftar server-nya) —
        // /stream tetap menunggu klik "Mulai Nobar".
        state.detail.episodeDetail = await getDetail(episode.url);
      } catch (error) {
        state.detail.episodeDetailError = error.apiMessage || error.message;
        console.warn(`nobarlk: detail episode ${episode.title} gagal:`, state.detail.episodeDetailError);
      }
      return interaction.editReply(renderDetail(state, token));
    }
    case 'srv': {
      if (!state.detail) return ephemeral(interaction, 'Pilih judul dulu sebelum memilih server.');
      const chosen = String(interaction.values?.[0] ?? '');
      if (!availableServers(state).some((s) => s.server === chosen)) {
        return ephemeral(interaction, 'Server itu tidak terdaftar untuk tontonan ini. Pilih dari daftar yang tersedia ya.');
      }
      state.detail.server = chosen;
      // Sesudah sesi dibuat (retry pasca-gagal): pilihan server baru
      // langsung mengambil stream baru untuk sesi yang sama.
      if (state.detail.sessionId) return retryStream(interaction, state, token);
      return interaction.update(renderDetail(state, token));
    }
    case 'start':
      return startSession(interaction, state, token);
    case 'stop':
      return stopFromButton(interaction, state, token);
    default:
      return ephemeral(interaction, 'Tombol tidak dikenal.');
  }
}

// Query /nobarsearch berupa URL halaman penuh (satu token http(s))
// diperlakukan sebagai target detail langsung.
function parseDirectUrl(query) {
  if (!query || /\s/.test(query)) return null;
  try {
    const u = new URL(query);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}

// URL halaman pencarian LK21 (/search?s=...) diterjemahkan jadi kata
// kunci supaya masuk jalur pencarian normal, bukan dibuka sebagai detail.
function searchQueryOfUrl(query) {
  const direct = parseDirectUrl(query);
  if (!direct) return null;
  return searchQueryFromUrl(direct);
}

// Dipakai /nobarlatest dan /nobarsearch: ambil halaman pertama, render
// katalog. Search API bisa belasan detik, jadi wajib deferReply.
// Khusus /nobarsearch dengan query berupa URL halaman langsung
// (mis. tautan dari situs LK21), halaman itu dibuka sebagai detail —
// pencarian kata kunci memang tidak mengindeks semua host/slug.
export async function startCatalog(interaction, { mode, type, query = null, apiPage = 1, limit = 8 } = {}) {
  await interaction.deferReply();
  const state = {
    ownerId: interaction.user.id,
    guildId: interaction.guildId ?? null,
    mode,
    type: mode === 'latest' ? normalizeTypeLatest(type) : normalizeTypeSearch(type),
    query: mode === 'search' ? (query ?? '').trim() : null,
    limit: mode === 'search' ? clampLimit(limit) : null,
    apiPage: clampPage(apiPage),
    viewIndex: 0,
    pages: new Map(),
    total: null,
    endOfPages: false,
    detail: null,
  };

  const directUrl = mode === 'search' ? parseDirectUrl(state.query) : null;
  // URL halaman pencarian situs (bukan halaman judul): pakai kata kuncinya.
  const urlSearch = mode === 'search' ? searchQueryOfUrl(state.query) : null;
  if (urlSearch !== null && directUrl) {
    if (!urlSearch) {
      return interaction.editReply({
        embeds: [errorEmbed('Link pencarian itu tidak berisi kata kunci. Coba tempel kata kuncinya langsung ya.')],
        components: [],
      });
    }
    state.query = urlSearch;
  } else if (directUrl) {
    await interaction.editReply({
      embeds: [loadingEmbed('Membuka halaman dari link…')],
    }).catch(() => {});
    let detail;
    try {
      detail = await getDetail(directUrl);
    } catch (error) {
      console.warn(`nobarlk: detail dari URL langsung gagal:`, error.message);
      return interaction.editReply({
        embeds: [errorEmbed(`Halaman dari link itu gagal dimuat dari API. Coba lagi sebentar lagi ya.`)],
        components: [],
      });
    }
    // Slug tidak dikenal oleh API menghasilkan halaman generik tanpa
    // server/episode sama sekali — itu bukan judul yang valid.
    if (!detail.servers?.length && !detail.episodes?.length) {
      return interaction.editReply({
        embeds: [errorEmbed('Halaman itu tidak ditemukan di katalog API. Periksa kembali link-nya ya.')],
        components: [],
      });
    }
    state.detail = {
      listing: {
        title: detail.title,
        url: directUrl,
        kind: detail.episodes?.length ? 'series' : 'movie',
        year: detail.year ?? null,
        rating: detail.rating ?? null,
        poster: detail.poster ?? null,
        season: null,
        duration: detail.duration ?? null,
        quality: detail.quality ?? null,
        episodes: detail.episodes?.length ?? null,
      },
      detail,
      detailError: null,
      episodeIndex: null,
      episodeDetail: null,
      episodeDetailError: null,
      server: null,
      sessionId: null,
      starting: false,
    };
    const token = remember(state);
    return interaction.editReply(renderDetail(state, token));
  }

  await interaction.editReply({
    embeds: [loadingEmbed(mode === 'search'
      ? `Mencari "${truncate(state.query, 80)}" di katalog Midnight Cinema…`
      : 'Memuat katalog terbaru Midnight Cinema…')],
  }).catch(() => {});

  let items;
  try {
    items = await loadPage(state, state.apiPage);
  } catch (error) {
    console.warn(`nobarlk: startCatalog mode=${mode} gagal:`, error.message);
    return interaction.editReply({ embeds: [errorEmbed(userFacingError(error))], components: [] });
  }
  if (!items.length) {
    const msg = mode === 'search'
      ? `API tidak mengembalikan hasil untuk "${truncate(state.query, 80)}". Coba kata kunci lain, atau tempel URL halaman LK21-nya langsung ya.`
      : 'Halaman katalog ini kosong dari API.';
    return interaction.editReply({ embeds: [errorEmbed(msg)], components: [] });
  }

  const token = remember(state);
  return interaction.editReply(renderCatalog(state, token));
}
