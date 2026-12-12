import { SlashCommandBuilder } from 'discord.js';

export default {
  data: new SlashCommandBuilder().setName('ping').setDescription('cek ping bot'),
  async execute(interaction) {
    const start = Date.now();
    await interaction.reply('ping...');
    const rtt = Date.now() - start;
    await interaction.editReply(
      `pong!\nroundtrip **${rtt}ms** · ws **${Math.round(interaction.client.ws.ping)}ms**`,
    );
  },
};
