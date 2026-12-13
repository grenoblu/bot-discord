// Interaksi katalog LK21 (tombol + select menu, prefix customId `nobarlk:`).
// Alur: daftar hasil (latest/search, pagination) -> pilih judul -> detail
// (+ pilih episode untuk series) -> "Mulai Nobar" membuat sesi per voice
// channel lalu membuka Discord Activity.
//
// Sinkronisasi playback TIDAK dilakukan Discord voice — itu tugas player
// di dalam Activity (state per room di `api/nobar`), sama seperti /nobar
// lama. Tombol di sini hanya membuat sesi + membuka layar Activity; media
// yang diputar di Activity adalah URL berizin pilihan pengguna (atau
// katalog SFM bawaan activity), bukan stream dari LK21.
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
  clampLimit,
  clampPage,
  getDetail,
  getLatest,
  normalizeTypeLatest,
  normalizeTypeSearch,
  searchLk21,
} from './api.js';
import { catalogEmbed, detailEmbed, errorEmbed, metaLine, sessionEmbed, truncate } from './embeds.js';
import {
  SessionStatus,
  activityApiBase,
  createSession,
  fetchActivityState,
  getSessionById,
  markLive,
  postActivityState,
  sessionRoomsFor,
  sessionTitleText,
  stopSession,
} from './sessions.js';

const VIEW_SIZE = 8;
const TOKEN_TTL_MS = 15 * 60 * 1000;

// State katalog per pesan (token di customId), pola sama dengan sfm.js:
// { ownerId, guildId, mode, type, query, limit, apiPage, viewIndex,
//   pages: Map<apiPage, items[]>, total, endOfPages, detail, expiresAt }
// detail: { listing, detail|null, detailError, episodeIndex, sessionId }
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

function renderDetail(state, token) {
  const d = state.detail;
  const episodeTitle = selectedEpisodeTitle(state);
  const embed = detailEmbed({
    listing: d.listing,
    detail: d.detail,
    detailError: d.detailError,
    episodeTitle,
  });

  const components = [];
  if (d.detail?.episodes?.length) {
    const select = new StringSelectMenuBuilder()
      .setCustomId(`nobarlk:ep:${token}`)
      .setPlaceholder(episodeTitle ? truncate(`Terpilih: ${episodeTitle}`, 100) : 'Pilih episode…')
      .addOptions(d.detail.episodes.map((ep, i) => ({
        label: truncate(ep.title, 100),
        value: String(i),
      })));
    components.push(new ActionRowBuilder().addComponents(select));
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
        // Series dengan daftar episode dari detail wajib memilih episode
        // dulu; series tanpa detail (fallback katalog) boleh langsung jalan.
        .setDisabled(Boolean(d.detail?.episodes?.length) && d.episodeIndex == null),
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

async function startSession(interaction, state, token) {
  const d = state.detail;
  if (!d?.listing) return ephemeral(interaction, 'Detail tontonan tidak ditemukan. Kembali ke hasil lalu pilih lagi ya.');
  if (d.sessionId) return ephemeral(interaction, 'Sesi untuk pilihan ini sudah dibuat. Lihat pesan sesi di bawahnya, atau /nobarinfo.');

  const voiceChannelId = interaction.member?.voice?.channelId
    ?? (interaction.channel?.type === ChannelType.GuildVoice ? interaction.channelId : null);
  const episodeTitle = selectedEpisodeTitle(state);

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
  });
  if (conflict) {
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

  const apiBase = activityApiBase();
  const rooms = sessionRoomsFor(session, instanceId ? [instanceId] : []);
  if (apiBase) {
    // Bersihkan video lama + titip judul sesi supaya layar Activity
    // menampilkan tontonan sesi ini (playback tetap pilihan pengguna di
    // dalam Activity).
    const ok = await postActivityState(apiBase, rooms, {
      videoUrl: '',
      playing: false,
      position: 0,
      stopped: false,
      title: sessionTitleText(session),
    });
    if (!ok) console.warn('nobarlk: seed state Activity gagal:', session.id);
  } else {
    session.rooms = rooms;
  }

  const guild = interaction.guild;
  if (launched) {
    // Ack sudah dipakai launchActivity -> papan sesi dikirim sebagai followUp.
    try {
      await interaction.followUp(sessionMessage(state, token, session, guild));
    } catch (error) {
      console.warn('nobarlk: followUp sesi gagal:', error.message);
      await interaction.followUp({
        content: 'Sesi nobar dimulai. Detail sesi: /nobarinfo',
        flags: MessageFlags.Ephemeral,
      }).catch(() => {});
    }
    return;
  }

  try {
    await interaction.update(sessionMessage(
      state, token, session, guild,
      'Sesi tercatat sebagai **lobby**. Layar Activity belum bisa dibuka dari tombol ini — '
      + 'host jalankan `/nobar` di voice channel yang sama untuk membuka layar nobar.',
    ));
  } catch {
    await interaction.followUp({
      content: 'Sesi nobar tercatat (lobby). Jalankan /nobar di voice channel untuk membuka layar nobar. Detail: /nobarinfo',
      flags: MessageFlags.Ephemeral,
    }).catch(() => {});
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
  const apiBase = activityApiBase();
  const rooms = sessionRoomsFor(session);
  if (apiBase && rooms.length) {
    const sync = await fetchActivityState(apiBase, rooms);
    await postActivityState(apiBase, rooms, {
      videoUrl: sync?.videoUrl ?? '',
      playing: false,
      position: Math.round(sync?.expectedPosition ?? sync?.position ?? 0),
      stopped: true,
      title: sessionTitleText(session),
    }).catch(() => {});
  }
  stopSession(session);
  return interaction.editReply(sessionMessage(state, token, session, interaction.guild, 'Sesi nobar dihentikan.'));
}

export async function handleNobarInteraction(interaction) {
  const [, action, token] = interaction.customId.split(':');
  const state = getView(token);
  if (!state) {
    return ephemeral(interaction, 'Sesi penjelajahan ini sudah kedaluwarsa. Jalankan ulang /nobarlatest atau /nobarsearch ya.');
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
      state.detail = { listing, detail, detailError, episodeIndex: null, sessionId: null };
      return interaction.editReply(renderDetail(state, token));
    }
    case 'back':
      state.detail = null;
      return interaction.update(renderCatalog(state, token));
    case 'ep': {
      if (!state.detail) return ephemeral(interaction, 'Pilih judul dulu sebelum memilih episode.');
      state.detail.episodeIndex = Number(interaction.values?.[0]);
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

// Dipakai /nobarlatest dan /nobarsearch: ambil halaman pertama, render
// katalog. Search API bisa belasan detik, jadi wajib deferReply.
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

  let items;
  try {
    items = await loadPage(state, state.apiPage);
  } catch (error) {
    console.warn(`nobarlk: startCatalog mode=${mode} gagal:`, error.message);
    return interaction.editReply({ embeds: [errorEmbed(userFacingError(error))], components: [] });
  }
  if (!items.length) {
    const msg = mode === 'search'
      ? `API tidak mengembalikan hasil untuk "${truncate(state.query, 80)}". Coba kata kunci lain ya.`
      : 'Halaman katalog ini kosong dari API.';
    return interaction.editReply({ embeds: [errorEmbed(msg)], components: [] });
  }

  const token = remember(state);
  return interaction.editReply(renderCatalog(state, token));
}
