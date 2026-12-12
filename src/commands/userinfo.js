import { EmbedBuilder, SlashCommandBuilder } from 'discord.js';

export default {
  data: new SlashCommandBuilder()
    .setName('userinfo')
    .setDescription('info user')
    .addUserOption((option) =>
      option.setName('user').setDescription('user mana? kosongin = kamu sendiri'),
    ),
  async execute(interaction) {
    const user = interaction.options.getUser('user') ?? interaction.user;
    const member = interaction.guild?.members.cache.get(user.id);

    const embed = new EmbedBuilder()
      .setTitle(user.username)
      .setThumbnail(user.displayAvatarURL({ size: 256 }))
      .setColor(0x5865f2)
      .addFields(
        { name: 'ID', value: user.id, inline: true },
        { name: 'akun dibuat', value: `<t:${Math.floor(user.createdTimestamp / 1000)}:F>`, inline: true },
      );

    if (member) {
      embed.addFields({
        name: 'join server',
        value: `<t:${Math.floor(member.joinedTimestamp / 1000)}:F>`,
        inline: true,
      });
    }

    await interaction.reply({ embeds: [embed] });
  },
};
