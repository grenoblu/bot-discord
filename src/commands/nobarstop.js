import { MessageFlags, SlashCommandBuilder } from 'discord.js';

/**
 * /nobarstop — hentikan sesi nobar di channel ini.
 * Bot men-set state room (channelId) ke stopped di backend activity;
 * semua client activity yang sedang polling akan menutup dirinya
 * (sdk.close()) dalam ~1,5 detik.
 */
export default {
  data: new SlashCommandBuilder()
    .setName('nobarstop')
    .setDescription('hentikan sesi nobar di channel ini'),
  async execute(interaction) {
    const apiBase = process.env.ACTIVITY_API_URL?.replace(/\/+$/, '');
    if (!apiBase) {
      return interaction.reply({
        content: 'ACTIVITY_API_URL belum diset — sesi nobar tidak bisa dikontrol dari bot. Tambahkan di .env bot (lihat ACTIVITY.md).',
        flags: MessageFlags.Ephemeral,
      });
    }

    // Kandidat room sama dengan saat seed: channelId + guild:<guildId>
    // (Android bisa poll ke room guild kalau channelId-nya kosong).
    const rooms = [...new Set([
      interaction.channelId,
      interaction.guildId ? `guild:${interaction.guildId}` : null,
    ].filter(Boolean))];

    let state = null;
    for (const room of rooms) {
      try {
        const res = await fetch(`${apiBase}/api/nobar?room=${encodeURIComponent(room)}`, {
          signal: AbortSignal.timeout(5000),
        });
        const data = await res.json().catch(() => null);
        if (data?.state && !data.state.stopped) { state = data.state; break; }
      } catch (error) {
        console.warn(`nobarstop: cek sesi gagal (${error.message})`);
      }
    }

    if (!state) {
      return interaction.reply({
        content: 'tidak ada sesi nobar aktif di channel ini.',
        flags: MessageFlags.Ephemeral,
      });
    }

    try {
      // Set stopped ke SEMUA kandidat room supaya client yang poll ke room
      // manapun (desktop/Android) ikut tertutup.
      for (const room of rooms) {
        const res = await fetch(`${apiBase}/api/nobar`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            room,
            videoUrl: state.videoUrl,
            playing: false,
            position: Math.round(state.expectedPosition ?? state.position ?? 0),
            stopped: true,
          }),
          signal: AbortSignal.timeout(5000),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
      }
    } catch (error) {
      console.error('nobarstop: set state stopped gagal:', error.message);
      return interaction.reply({
        content: 'gagal menghentikan sesi nobar, coba lagi ya.',
        flags: MessageFlags.Ephemeral,
      });
    }

    await interaction.reply({ content: '🛑 sesi nobar dihentikan — activity peserta akan tertutup sebentar lagi.' });
  },
};
