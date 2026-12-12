import { SlashCommandBuilder } from 'discord.js';
import { buildAllMenuRow, buildMainMenu } from '../menu/helpMenu.js';

export default {
  data: new SlashCommandBuilder().setName('help').setDescription('menu command'),
  async execute(interaction) {
    const embed = await buildMainMenu(interaction.client, interaction.user.username);
    await interaction.reply({ embeds: [embed], components: [buildAllMenuRow()] });
  },
};
