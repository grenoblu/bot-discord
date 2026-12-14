import { SlashCommandBuilder } from 'discord.js';
import { startCatalog } from '../lk21/buttons.js';

/**
 * /nobarsearch — cari film/series dari katalog LK21 berdasarkan judul.
 * API search lambat (terukur 12–28 detik) dan mendukung q/page/type/limit;
 * startCatalog menangani deferReply + pagination-nya.
 */
export default {
  data: new SlashCommandBuilder()
    .setName('nobarsearch')
    .setDescription('cari film/series di katalog LK21 berdasarkan judul')
    .addStringOption((option) =>
      option
        .setName('query')
        .setDescription('judul yang dicari, atau URL halaman LK21 langsung')
        .setRequired(true)
        .setMinLength(1)
        .setMaxLength(300),
    )
    .addStringOption((option) =>
      option
        .setName('type')
        .setDescription('kategori pencarian')
        .setRequired(false)
        .addChoices(
          { name: 'Semua', value: 'all' },
          { name: 'Film', value: 'movie' },
          { name: 'Series', value: 'series' },
        ),
    )
    .addIntegerOption((option) =>
      option
        .setName('page')
        .setDescription('halaman hasil API (default 1)')
        .setRequired(false)
        .setMinValue(1)
        .setMaxValue(1000),
    )
    .addIntegerOption((option) =>
      option
        .setName('limit')
        .setDescription('jumlah hasil per halaman API (default 8)')
        .setRequired(false)
        .setMinValue(1)
        .setMaxValue(10),
    ),
  async execute(interaction) {
    await startCatalog(interaction, {
      mode: 'search',
      query: interaction.options.getString('query'),
      type: interaction.options.getString('type') ?? 'all',
      apiPage: interaction.options.getInteger('page') ?? 1,
      limit: interaction.options.getInteger('limit') ?? 8,
    });
  },
};
