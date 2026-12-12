import { randomUUID } from 'node:crypto';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { collectPool, directMediaUrl, searchSfm } from '../nsfw/sfm.js';

const PAGE_SIZE = 8;

// Sesi navigasi per pesan.
// mode 'api': halaman diambil dari API (&page=N), di-cache di state.pages
// mode 'pool': hasil query asli <3 lalu diperluas (varian spasi/kategori),
//              halaman = potongan pool per PAGE_SIZE
// state: { query, mode, pool?, pages?: Map<number, items[]>, page, index, lastPage? }
const sessions = new Map();

function remember(sessionId, state) {
  sessions.set(sessionId, state);
  if (sessions.size > 100) sessions.delete(sessions.keys().next().value);
}

function pageItems(state) {
  if (state.mode === 'pool') return state.pool.slice((state.page - 1) * PAGE_SIZE, state.page * PAGE_SIZE);
  return state.pages.get(state.page) ?? [];
}

function canPrevPage(state) {
  return state.page > 1;
}

function canNextPage(state) {
  if (state.mode === 'pool') return state.page * PAGE_SIZE < state.pool.length;
  if (state.lastPage) return false;
  // Halaman penuh (8) mengindikasikan kemungkinan masih ada halaman berikut.
  return pageItems(state).length === PAGE_SIZE;
}

function contentFor(state) {
  const items = pageItems(state);
  const item = items[state.index];
  if (!item) return '';
  const url = directMediaUrl(item) || item.link || item.title;
  // Nomor video: absolut lintas halaman. Di mode pool totalnya diketahui,
  // di mode API total belum ketahuan jadi tampilkan juga posisi di halaman ini.
  const absolute = (state.page - 1) * PAGE_SIZE + state.index + 1;
  const caption =
    state.mode === 'pool'
      ? `Video ${absolute}/${state.pool.length} • Page ${state.page}`
      : `Video ke-${absolute} • Page ${state.page} (${state.index + 1}/${items.length} di page ini)`;
  return `${caption}\n${url}`;
}

function navRow(sessionId, state) {
  const items = pageItems(state);
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`sfm:nav:${sessionId}:prevPage`)
      .setEmoji('⏮️')
      .setLabel(canPrevPage(state) ? `Page ${state.page - 1}` : 'Prev Page')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(!canPrevPage(state)),
    new ButtonBuilder()
      .setCustomId(`sfm:nav:${sessionId}:prevVid`)
      .setEmoji('◀️')
      .setStyle(ButtonStyle.Primary)
      .setDisabled(state.index <= 0),
    new ButtonBuilder()
      .setCustomId(`sfm:nav:${sessionId}:nextVid`)
      .setEmoji('▶️')
      .setStyle(ButtonStyle.Primary)
      .setDisabled(state.index >= items.length - 1),
    new ButtonBuilder()
      .setCustomId(`sfm:nav:${sessionId}:nextPage`)
      .setEmoji('⏭️')
      .setLabel(canNextPage(state) ? `Page ${state.page + 1}` : 'Next Page')
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(!canNextPage(state)),
  );
}

export async function handleSfmButton(interaction) {
  const [, , sessionId, action] = interaction.customId.split(':');
  const state = sessions.get(sessionId);
  if (!state) {
    return interaction.reply({ content: 'sesi navigasi sudah kedaluwarsa, pakai /sfm lagi ya', flags: MessageFlags.Ephemeral });
  }

  const items = pageItems(state);

  if (action === 'prevVid' || action === 'nextVid') {
    state.index =
      action === 'nextVid' ? Math.min(state.index + 1, items.length - 1) : Math.max(state.index - 1, 0);
  } else if (action === 'prevPage') {
    if (!canPrevPage(state)) return;
    state.page -= 1;
    state.index = 0;
  } else if (action === 'nextPage') {
    if (!canNextPage(state)) return;
    if (state.mode === 'pool') {
      state.page += 1;
      state.index = 0;
    } else {
      const target = state.page + 1;
      let nextItems = state.pages.get(target);
      if (!nextItems) {
        try {
          nextItems = await searchSfm(state.query, target);
        } catch {
          return interaction.reply({ content: 'gagal memuat halaman berikutnya, coba lagi', flags: MessageFlags.Ephemeral });
        }
        // API mengulang halaman sebelumnya saat page melebihi total hasil:
        // semua item sudah pernah tampil -> anggap halaman terakhir.
        const seen = new Set([...state.pages.values()].flat().map((i) => i.link || i.video_1 || i.title));
        if (nextItems.length === 0 || nextItems.every((i) => seen.has(i.link || i.video_1 || i.title))) {
          state.lastPage = true;
          await interaction.update({ content: contentFor(state), components: [navRow(sessionId, state)] });
          return interaction.followUp?.({ content: 'sudah di halaman terakhir', flags: MessageFlags.Ephemeral });
        }
        state.pages.set(target, nextItems);
      }
      state.page = target;
      state.index = 0;
    }
  } else {
    return;
  }

  await interaction.update({ content: contentFor(state), components: [navRow(sessionId, state)] });
}

export default {
  data: new SlashCommandBuilder()
    .setName('sfm')
    .setDescription('cari video sfm')
    .addStringOption((option) =>
      option.setName('query').setDescription('kata kunci').setRequired(true).setMinLength(1).setMaxLength(100),
    ),
  async execute(interaction) {
    await interaction.deferReply();
    const query = interaction.options.getString('query');
    const firstPage = await searchSfm(query, 1).catch((error) => {
      console.error('sfm gagal:', error.message);
      return [];
    });

    let state;
    if (firstPage.length >= 3) {
      state = { query, mode: 'api', pages: new Map([[1, firstPage]]), page: 1, index: 0, lastPage: false };
    } else {
      const pool = await collectPool(query, firstPage);
      state = { query, mode: 'pool', pool, page: 1, index: 0, lastPage: false };
    }

    if (pageItems(state).length === 0) {
      return interaction.editReply({ content: 'tidak ada hasil untuk pencarian itu' });
    }

    const sessionId = randomUUID().replaceAll('-', '').slice(0, 16);
    remember(sessionId, state);
    console.log(`sfm: query="${query}" mode=${state.mode} results=${pageItems(state).length} page=1`);

    await interaction.editReply({ content: contentFor(state), components: [navRow(sessionId, state)] });
  },
};
