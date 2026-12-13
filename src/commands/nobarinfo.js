import { ChannelType, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { sessionEmbed } from '../lk21/embeds.js';
import { activityApiBase, fetchActivityState, findSession, sessionRoomsFor } from '../lk21/sessions.js';

/**
 * /nobarinfo — info satu sesi nobar: host, judul, voice channel, peserta
 * terdeteksi (live), durasi, status + status sinkron Activity bila ada.
 * Default: sesi di voice channel kamu sekarang; bisa juga dari tombol
 * Mulai Nobar (sesi lobby dari katalog LK21).
 */
export default {
  data: new SlashCommandBuilder()
    .setName('nobarinfo')
    .setDescription('info sesi nobar di voice channel kamu')
    .addChannelOption((option) =>
      option
        .setName('voice')
        .setDescription('voice channel sesi (opsional)')
        .setRequired(false)
        .addChannelTypes(ChannelType.GuildVoice),
    ),
  async execute(interaction) {
    if (!interaction.inGuild()) {
      return interaction.reply({
        content: 'command ini hanya bisa dipakai di dalam server.',
        flags: MessageFlags.Ephemeral,
      });
    }

    const voiceOption = interaction.options.getChannel('voice');
    const memberVoiceId = interaction.member?.voice?.channelId ?? null;
    const session = voiceOption
      ? findSession({ guildId: interaction.guildId, voiceChannelId: voiceOption.id })
      : findSession({
        guildId: interaction.guildId,
        voiceChannelId: memberVoiceId,
        textChannelId: interaction.channelId,
      });

    if (!session) {
      return interaction.reply({
        content: 'tidak ada sesi nobar di voice channel ini. Masuk voice dulu, lalu buat sesi lewat /nobar atau tombol Mulai Nobar dari katalog ya.',
        flags: MessageFlags.Ephemeral,
      });
    }

    // Status sinkron Activity diambil dari backend (best effort) —
    // defer dulu supaya tidak menabrak batas ack 3 detik.
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const apiBase = activityApiBase();
    const syncState = apiBase ? await fetchActivityState(apiBase, sessionRoomsFor(session)) : null;
    return interaction.editReply({
      embeds: [sessionEmbed(session, { guild: interaction.guild, syncState })],
    });
  },
};
