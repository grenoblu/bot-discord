import { EmbedBuilder, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { getRule34 } from '../nsfw/rule34.js';

const RATING_COLORS = { safe: 0x57f287, questionable: 0xfee75c, explicit: 0xed4245 };

export default {
  data: new SlashCommandBuilder()
    .setName('rule34')
    .setDescription('cari gambar di rule34')
    .addStringOption((option) =>
      option.setName('tags').setDescription('tag, pisahkan spasi').setRequired(true).setMinLength(1).setMaxLength(100),
    ),
  async execute(interaction) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const tags = interaction.options.getString('tags');
    const results = await getRule34(tags, 3);

    if (results.length === 0) {
      return interaction.editReply({ content: 'tidak ada hasil untuk tag itu' });
    }

    const first = results[0];
    const isVideo = /\.(mp4|webm|gifv)(\?|$)/i.test(first.image ?? '');
    const embed = new EmbedBuilder()
      .setTitle(`rule34: ${tags}`.slice(0, 256))
      .setColor(RATING_COLORS[first.rating] ?? 0x5865f2)
      .setDescription(
        [
          `rating: ${first.rating}`,
          /^https?:\/\//.test(first.source) ? `[sumber](${first.source})` : `sumber: ${first.source}`,
          isVideo ? `[buka video](${first.image})` : '',
          first.tags ? `\n${first.tags.slice(0, 300)}` : '',
        ]
          .filter(Boolean)
          .join('\n'),
      );

    if (!isVideo && first.image) embed.setImage(first.image);
    else if (first.image) embed.setURL(first.image);

    if (results.length > 1) {
      embed.addFields({
        name: 'hasil lain',
        value: results
          .slice(1)
          .map((r, i) => `[${i + 2}](${r.image})`)
          .join(' · ')
          .slice(0, 1024),
      });
    }

    await interaction.editReply({ embeds: [embed] });
  },
};
