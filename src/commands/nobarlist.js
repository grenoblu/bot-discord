import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import { listEmbed } from '../lk21/embeds.js';
import { countParticipants, listSessions } from '../lk21/sessions.js';

/**
 * /nobarlist — semua sesi nobar aktif di server ini (per voice channel).
 * Peserta dihitung live dari keanggotaan voice channel saat ini.
 */
export default {
  data: new SlashCommandBuilder()
    .setName('nobarlist')
    .setDescription('daftar sesi nobar aktif di server ini'),
  async execute(interaction) {
    if (!interaction.inGuild()) {
      return interaction.reply({
        content: 'command ini hanya bisa dipakai di dalam server.',
        flags: MessageFlags.Ephemeral,
      });
    }
    const sessions = listSessions(interaction.guildId);
    if (!sessions.length) {
      return interaction.reply({
        content: 'belum ada sesi nobar aktif di server ini. Mulai dari /nobarlatest atau /nobarsearch ya.',
        flags: MessageFlags.Ephemeral,
      });
    }
    const rows = sessions.map((session) => ({
      session,
      participants: countParticipants(interaction.guild, session.voiceChannelId),
    }));
    return interaction.reply({ embeds: [listEmbed(rows)], flags: MessageFlags.Ephemeral });
  },
};
