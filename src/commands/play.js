import { EmbedBuilder, SlashCommandBuilder } from 'discord.js';
import { buildMusicButtons, getQueue, join, playNext, prefetchNext, resolveTrack, videoIdOf } from '../music/manager.js';

export default {
  data: new SlashCommandBuilder()
    .setName('play')
    .setDescription('putar lagu')
    .addStringOption((option) =>
      option
        .setName('music')
        .setDescription('judul lagu / link youtube')
        .setRequired(true),
    ),
  async execute(interaction) {
    await interaction.deferReply();

    if (!interaction.member?.voice?.channel) {
      return interaction.editReply({ content: 'masuk vc dulu bre' });
    }

    // Join voice + cari lagu jalan bersamaan. Playback dimulai begitu lagu ketemu,
    // tanpa menunggu voice handshake selesai (audio buffering di background).
    let joinError = null;
    const joinPromise = join(interaction).catch((error) => {
      joinError = error;
      return null;
    });

    let track;
    try {
      track = await resolveTrack(interaction.options.getString('music'));
    } catch (error) {
      return interaction.editReply({ content: `ga ketemu lagunya — ${error.message}` });
    }

    const queue = getQueue(interaction.guildId);
    const isFirst = !queue.playing;
    queue.tracks.push(track);
    const position = queue.tracks.length;
    if (isFirst) playNext(interaction.guildId);
    prefetchNext(interaction.guildId);

    const voiceChannel = await joinPromise;
    if (joinError) {
      return interaction.editReply({ content: joinError.message });
    }

    const embed = new EmbedBuilder()
      .setColor(0x5865f2)
      .setTitle(isFirst ? 'lagi muter' : 'masuk antrian')
      .setDescription(
        `**${track.title}**${track.duration && track.duration !== 'NA' ? ` \`${track.duration}\`` : ''}`,
      )
      .setURL(track.url)
      .setFooter({ text: isFirst ? voiceChannel.name : `antrian #${position}` });

    const videoId = videoIdOf(track.url);
    if (videoId) embed.setImage(`https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`);

    const message = await interaction.editReply({ embeds: [embed], components: buildMusicButtons(queue) });
    queue.message = message;
  },
};
