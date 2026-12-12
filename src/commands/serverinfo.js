import { EmbedBuilder, SlashCommandBuilder } from 'discord.js';

export default {
  data: new SlashCommandBuilder().setName('serverinfo').setDescription('info server'),
  async execute(interaction) {
    const { guild } = interaction;
    const embed = new EmbedBuilder()
      .setTitle(guild.name)
      .setThumbnail(guild.iconURL({ size: 256 }))
      .setColor(0x5865f2)
      .addFields(
        { name: 'owner', value: `<@${guild.ownerId}>`, inline: true },
        { name: 'member', value: `${guild.memberCount}`, inline: true },
        { name: 'dibuat', value: `<t:${Math.floor(guild.createdTimestamp / 1000)}:F>`, inline: true },
      );
    await interaction.reply({ embeds: [embed] });
  },
};
