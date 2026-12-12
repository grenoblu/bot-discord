import { SlashCommandBuilder } from 'discord.js';
import { stopAll } from '../music/manager.js';

export default {
  data: new SlashCommandBuilder().setName('stop').setDescription('stop musik + keluar vc'),
  async execute(interaction) {
    stopAll(interaction.guildId);
    await interaction.reply('udah stop, bot keluar vc');
  },
};
