import { ChannelType, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { sessionEmbed, truncate } from '../lk21/embeds.js';
import {
  activityApiBase,
  fetchActivityState,
  findSession,
  findSessionByRef,
  listSessions,
  postActivityState,
  sessionTitleText,
} from '../lk21/sessions.js';
import {
  sessionAutocompleteChoices,
  sessionPickRow,
} from '../lk21/sessionStop.js';
import { stopNobarSession } from '../lk21/stop.js';

const ACTIVITY_NOTE = {
  stopped: 'Layar Activity peserta akan tertutup sebentar lagi.',
  failed: 'State Activity gagal dikirim, tapi sesi sudah ditandai berhenti di bot. Kalau layar nobar masih terbuka, tutup manual ya.',
  skipped: 'Sesi dihentikan. (Backend Activity tidak dikonfigurasi, jadi layar tidak bisa ditutup dari bot.)',
};

// Fallback untuk sesi yang tidak tercatat di registry (mis. dibuat versi bot
// lama sebelum persistensi): hentikan lewat state room Activity apa adanya.
async function stopLegacyActivity(interaction, apiBase) {
  const rooms = [...new Set([
    interaction.channelId,
    interaction.guildId ? `guild:${interaction.guildId}` : null,
  ].filter(Boolean))];
  const state = await fetchActivityState(apiBase, rooms).catch(() => null);
  if (!state || state.stopped) return false;
  const ok = await postActivityState(apiBase, rooms, {
    videoUrl: state.videoUrl ?? '',
    fallbackUrl: '',
    playing: false,
    position: Math.round(state.expectedPosition ?? state.position ?? 0),
    stopped: true,
    title: state.title ?? null,
  }).catch(() => false);
  await interaction.editReply({
    content: ok
      ? '🛑 Sesi Activity di channel ini dihentikan (sesi ini tidak tercatat di registry bot).'
      : 'Sesi Activity ditemukan tapi gagal dihentikan. Coba lagi sebentar lagi ya.',
  });
  return true;
}

/**
 * /nobarstop — hentikan SATU sesi nobar pilihan.
 * Target ditentukan berurutan dari opsi `sesi`, `voice`, voice channel
 * tempat pemakai berada, lalu sesi di text channel yang sama. Kalau masih
 * ambigu, bot menampilkan menu pilih sesi (tidak pernah menebak).
 */
export default {
  data: new SlashCommandBuilder()
    .setName('nobarstop')
    .setDescription('hentikan satu sesi nobar pilihan')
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
        .setDescription('voice channel sesi yang mau dihentikan')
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

    const voiceOption = interaction.options.getChannel('voice');
    const ref = interaction.options.getString('sesi');
    const memberVoiceId = interaction.member?.voice?.channelId ?? null;

    // Resolusi ketat: kalau user menyebut sesi/voice spesifik, jangan
    // jatuh ke sesi lain di channel berbeda.
    let session = null;
    if (ref) session = findSessionByRef(interaction.guildId, ref);
    else if (voiceOption) session = findSession({ guildId: interaction.guildId, voiceChannelId: voiceOption.id });
    else if (memberVoiceId) session = findSession({ guildId: interaction.guildId, voiceChannelId: memberVoiceId });
    else session = findSession({ guildId: interaction.guildId, textChannelId: interaction.channelId });

    const sessions = listSessions(interaction.guildId);
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    if (!session) {
      if (ref || voiceOption) {
        return interaction.editReply({
          content: ref
            ? `Tidak ada sesi aktif yang cocok dengan "${truncate(ref, 60)}". Cek /nobarlist ya.`
            : 'Tidak ada sesi nobar aktif di voice channel itu.',
        });
      }
      if (sessions.length) {
        return interaction.editReply({
          content: sessions.length === 1 && !memberVoiceId
            ? 'Pilih sesi yang mau dihentikan:'
            : 'Ada beberapa sesi nobar. Pilih yang mau dihentikan:',
          components: [sessionPickRow(sessions)],
        });
      }
      const apiBase = activityApiBase();
      if (apiBase && await stopLegacyActivity(interaction, apiBase)) return;
      return interaction.editReply({
        content: 'Tidak ada sesi nobar aktif di server ini.',
      });
    }

    const { activity } = await stopNobarSession(session);
    return interaction.editReply({
      content: `🛑 **${truncate(sessionTitleText(session), 80)}** dihentikan. ${ACTIVITY_NOTE[activity]}`,
      embeds: [sessionEmbed(session, { guild: interaction.guild })],
    });
  },
};
