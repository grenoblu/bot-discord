import { SlashCommandBuilder } from 'discord.js';
import { startCatalog } from '../lk21/buttons.js';

/**
 * /nobarlatest — jelajahi film/series terbaru dari katalog LK21.
 * Pagination dua lapis: potongan hasil per halaman API, lalu pindah
 * halaman API dengan tombol Hal. N di pesan yang sama.
 */
export default {
  data: new SlashCommandBuilder()
    .setName('nobarlatest')
    .setDescription('jelajahi film/series terbaru (Midnight Cinema)')
    .addStringOption((option) =>
      option
        .setName('type')
        .setDescription('kategori katalog')
        .setRequired(false)
        .addChoices(
          { name: 'Film', value: 'movie' },
          { name: 'Series', value: 'series' },
        ),
    )
    .addIntegerOption((option) =>
      option
        .setName('page')
        .setDescription('halaman API (default 1)')
        .setRequired(false)
        .setMinValue(1)
        .setMaxValue(1000),
    ),
  async execute(interaction) {
    await startCatalog(interaction, {
      mode: 'latest',
      type: interaction.options.getString('type') ?? 'movie',
      apiPage: interaction.options.getInteger('page') ?? 1,
    });
  },
};
