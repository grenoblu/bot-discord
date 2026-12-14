import { SlashCommandBuilder } from 'discord.js';
import { buildMainMenu, buildMainRows } from '../menu/helpMenu.js';

export default {
  data: new SlashCommandBuilder().setName('help').setDescription('menu command'),
  async execute(interaction) {
    const embed = await buildMainMenu(interaction.client, interaction.user.username);
    const rows = await buildMainRows(interaction.client);
    await interaction.reply({ embeds: [embed], components: rows });
  },
};
