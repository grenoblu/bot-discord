import { ChannelType, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { sessionEmbed, truncate } from '../lk21/embeds.js';
import {
  activityApiBase,
  controlRoomsFor,
  fetchActivityState,
  findSession,
  findSessionByRef,
  listSessions,
} from '../lk21/sessions.js';
import { sessionAutocompleteChoices } from '../lk21/sessionStop.js';

/**
 * /nobarinfo — info satu sesi nobar: host, judul, voice channel, peserta
 * terdeteksi (live), durasi, status + status sinkron Activity bila ada.
 * Target: opsi `sesi`, lalu voice channel yang dipilih / ditempati, lalu
 * sesi di text channel ini.
 */
export default {
  data: new SlashCommandBuilder()
    .setName('nobarinfo')
    .setDescription('info sesi nobar di voice channel kamu')
    .addStringOption((option) =>
      option
        .setName('sesi')
        .setDescription('id atau judul sesi (mulai mengetik untuk melihat daftar)')
        .setRequired(false)
        .setAutocomplete(true),
    )
    .addChannelOption((option) =>
      option
        .setName('voice')
        .setDescription('voice channel sesi (opsional)')
        .setRequired(false)
        .addChannelTypes(ChannelType.GuildVoice),
    ),
  async autocomplete(interaction) {
    const focused = interaction.options.getFocused(true);
    const sessions = interaction.guildId ? listSessions(interaction.guildId) : [];
    const choices = focused.name === 'sesi'
      ? sessionAutocompleteChoices(sessions, focused.value)
      : [];
    return interaction.respond(choices).catch(() => {});
  },
  async execute(interaction) {
    if (!interaction.inGuild()) {
      return interaction.reply({
        content: 'command ini hanya bisa dipakai di dalam server.',
        flags: MessageFlags.Ephemeral,
      });
    }

    const ref = interaction.options.getString('sesi');
    const voiceOption = interaction.options.getChannel('voice');
    const memberVoiceId = interaction.member?.voice?.channelId ?? null;
    const session = ref
      ? findSessionByRef(interaction.guildId, ref)
      : voiceOption
        ? findSession({ guildId: interaction.guildId, voiceChannelId: voiceOption.id })
        : findSession({
          guildId: interaction.guildId,
          voiceChannelId: memberVoiceId,
          textChannelId: interaction.channelId,
        });

    if (!session) {
      return interaction.reply({
        content: ref
          ? `Tidak ada sesi aktif yang cocok dengan "${truncate(ref, 60)}". Cek /nobarlist ya.`
          : 'tidak ada sesi nobar di voice channel ini. Masuk voice dulu, lalu buat sesi lewat /nobar atau tombol Mulai Nobar dari katalog ya.',
        flags: MessageFlags.Ephemeral,
      });
    }

    // Status sinkron Activity diambil dari backend (best effort) —
    // defer dulu supaya tidak menabrak batas ack 3 detik.
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const apiBase = activityApiBase();
    const syncState = apiBase ? await fetchActivityState(apiBase, controlRoomsFor(session)) : null;
    return interaction.editReply({
      embeds: [sessionEmbed(session, { guild: interaction.guild, syncState })],
    });
  },
};
