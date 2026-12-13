// Interaksi pemilihan sesi untuk /nobarstop (select menu `nobarstop:pick`)
// dan helper daftar sesi (autocomplete + menu). Tujuan utamanya: /nobarstop
// hanya menghentikan sesi yang dipilih, bukan semua sesi di server.
import { ActionRowBuilder, StringSelectMenuBuilder } from 'discord.js';
import { sessionEmbed, truncate } from './embeds.js';
import { getSessionById, listSessions, SessionStatus } from './sessions.js';
import { stopNobarSession } from './stop.js';

export function sessionOptionLabel(session) {
  const status = session.status === SessionStatus.LIVE ? 'live' : 'lobby';
  return truncate(`${session.title} · ${status} · ${session.id}`, 100);
}

export function sessionOptionDescription(session) {
  const parts = [session.voiceChannelId ? `voice ${session.voiceChannelId}` : 'tanpa voice'];
  if (session.episodeTitle) parts.push(session.episodeTitle);
  parts.push(`host ${session.hostId}`);
  return truncate(parts.join(' · '), 100);
}

// Opsi autocomplete dari sesi aktif (maks 25, batas Discord).
export function sessionAutocompleteChoices(sessions, focused) {
  const needle = String(focused ?? '').trim().toLowerCase();
  return sessions
    .filter((s) => !needle
      || s.id.toLowerCase().startsWith(needle)
      || String(s.title ?? '').toLowerCase().includes(needle))
    .slice(0, 25)
    .map((s) => ({ name: sessionOptionLabel(s), value: s.id }));
}

export function sessionPickRow(sessions) {
  const options = sessions.slice(0, 25).map((s) => ({
    label: sessionOptionLabel(s),
    description: sessionOptionDescription(s),
    value: s.id,
  }));
  const select = new StringSelectMenuBuilder()
    .setCustomId('nobarstop:pick')
    .setPlaceholder('Pilih sesi nobar yang mau dihentikan…')
    .addOptions(options);
  return new ActionRowBuilder().addComponents(select);
}

export async function handleSessionStopInteraction(interaction) {
  const sessionId = interaction.values?.[0];
  const session = sessionId ? getSessionById(sessionId) : null;
  if (!session || session.status === SessionStatus.STOPPED) {
    return interaction.update({
      content: 'Sesi itu sudah tidak aktif (mungkin baru saja dihentikan atau kedaluwarsa). Cek /nobarlist ya.',
      embeds: [],
      components: [],
    }).catch(() => {});
  }

  // Stop Activity bisa butuh beberapa detik -> ack dulu, baru edit.
  await interaction.deferUpdate();
  const { activity } = await stopNobarSession(session);

  const note = activity === 'failed'
    ? 'State Activity gagal dikirim, tapi sesi sudah ditandai berhenti di bot. Kalau layar nobar masih terbuka, tutup manual ya.'
    : activity === 'skipped'
      ? 'Sesi dihentikan. (Backend Activity tidak dikonfigurasi, jadi layar tidak bisa ditutup dari bot.)'
      : 'Layar Activity peserta akan tertutup sebentar lagi.';

  return interaction.editReply({
    content: `🛑 **${truncate(session.title, 80)}** dihentikan. ${note}`,
    embeds: [sessionEmbed(session, { guild: interaction.guild })],
    components: [],
  });
}
