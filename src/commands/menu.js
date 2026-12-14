import { SlashCommandBuilder } from 'discord.js';
import {
  GROUPS,
  buildCategoryEmbed,
  buildCategoryRows,
  buildMainMenu,
  buildMainRows,
  findGroupByName,
} from '../menu/helpMenu.js';

export default {
  data: new SlashCommandBuilder()
    .setName('menu')
    .setDescription('menu command')
    .addStringOption((option) =>
      option
        .setName('kategori')
        .setDescription('langsung buka menu kategori ini (opsional)')
        .setRequired(false)
        .addChoices(...GROUPS.map((g) => ({ name: `Menu ${g.title}`, value: g.title.toLowerCase() }))),
    ),
  async execute(interaction) {
    // Log diagnostik: membuktikan instance mana yang menjawab /menu.
    console.log(`[menu] dieksekusi oleh ${interaction.user.username} kategori=${interaction.options.getString('kategori') ?? '-'} guild=${interaction.guildId ?? '-'}`);
    const kategori = interaction.options.getString('kategori');
    const index = kategori ? findGroupByName(kategori) : -1;
    if (index >= 0) {
      const embed = buildCategoryEmbed(interaction.client, index);
      const rows = await buildCategoryRows(interaction.client);
      await interaction.reply({ embeds: [embed], components: rows });
      return;
    }
    const embed = await buildMainMenu(interaction.client, interaction.user.username);
    const rows = await buildMainRows(interaction.client);
    await interaction.reply({ embeds: [embed], components: rows });
  },
};
