import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import {
  activityApiBase,
  fetchActivityState,
  findSession,
  sessionRoomsFor,
  sessionTitleText,
  stopSession,
} from '../lk21/sessions.js';

/**
 * /nobarstop — hentikan sesi nobar di channel/voice ini.
 * Bot men-set state room (channelId) ke stopped di backend activity;
 * semua client activity yang sedang polling akan menutup dirinya
 * (sdk.close()) dalam ~1,5 detik. Sesi yang tercatat di registry bot
 * (termasuk lobby dari katalog LK21) ikut dihentikan.
 */
export default {
  data: new SlashCommandBuilder()
    .setName('nobarstop')
    .setDescription('hentikan sesi nobar di channel ini'),
  async execute(interaction) {
    const apiBase = activityApiBase();

    // Kandidat room sama dengan saat seed: channelId + guild:<guildId>
    // (Android bisa poll ke room guild kalau channelId-nya kosong),
    // ditambah room sesi yang tercatat (voice/instance).
    const session = interaction.guildId
      ? findSession({
        guildId: interaction.guildId,
        voiceChannelId: interaction.member?.voice?.channelId ?? null,
        textChannelId: interaction.channelId,
      })
      : null;
    const rooms = [...new Set([
      interaction.channelId,
      interaction.guildId ? `guild:${interaction.guildId}` : null,
      ...(session ? sessionRoomsFor(session) : []),
    ].filter(Boolean))];

    let state = null;
    if (apiBase) {
      state = await fetchActivityState(apiBase, rooms).catch((error) => {
        console.warn(`nobarstop: cek sesi gagal (${error.message})`);
        return null;
      });
      if (state?.stopped) state = null;
    }

    if (!state && !session) {
      return interaction.reply({
        content: apiBase
          ? 'tidak ada sesi nobar aktif di channel ini.'
          : 'ACTIVITY_API_URL belum diset — sesi nobar tidak bisa dikontrol dari bot. Tambahkan di .env bot (lihat ACTIVITY.md).',
        flags: MessageFlags.Ephemeral,
      });
    }

    if (state) {
      try {
        // Set stopped ke SEMUA kandidat room supaya client yang poll ke room
        // manapun (desktop/Android) ikut tertutup.
        const results = await Promise.allSettled(rooms.map((room) => fetch(`${apiBase}/api/nobar`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            room,
            videoUrl: state.videoUrl,
            playing: false,
            position: Math.round(state.expectedPosition ?? state.position ?? 0),
            stopped: true,
            title: state.title ?? (session ? sessionTitleText(session) : null),
          }),
          signal: AbortSignal.timeout(5000),
        }).then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res;
        })));
        if (results.some((r) => r.status === 'rejected')) throw new Error('sebagian room gagal di-set stopped');
      } catch (error) {
        console.error('nobarstop: set state stopped gagal:', error.message);
        return interaction.reply({
          content: 'gagal menghentikan sesi nobar, coba lagi ya.',
          flags: MessageFlags.Ephemeral,
        });
      }
    }

    if (session) stopSession(session);

    await interaction.reply({ content: '🛑 sesi nobar dihentikan — activity peserta akan tertutup sebentar lagi.' });
  },
};
