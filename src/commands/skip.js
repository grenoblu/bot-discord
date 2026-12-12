import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import { skipTrack } from '../music/manager.js';

export default {
  data: new SlashCommandBuilder().setName('skip').setDescription('skip lagu'),
  async execute(interaction) {
    if (!skipTrack(interaction.guildId)) {
      return interaction.reply({ content: 'ga ada lagu yang muter', flags: MessageFlags.Ephemeral });
    }
    await interaction.reply('di-skip');
  },
};
