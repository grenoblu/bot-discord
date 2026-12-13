import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import { directMediaUrl, searchSfm } from '../nsfw/sfm.js';

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms)),
  ]);
}

/**
 * /nobar — buka Discord Activity nonton bareng di channel ini.
 * Query opsional: URL video langsung, atau kata kunci SFM (hasil pertama dipakai).
 * Room sinkronisasi = channelId, state di-seed ke backend activity (Vercel)
 * sebelum activity dibuka supaya semua peserta mulai dari video + posisi 0.
 * Lawan waktu ack 3 detik: pencarian dibatasi 2,5 detik, gagal pun tetap launch.
 */
export default {
  data: new SlashCommandBuilder()
    .setName('nobar')
    .setDescription('nonton bareng via Activity (Discord)')
    .addStringOption((option) =>
      option
        .setName('query')
        .setDescription('URL video atau kata kunci sfm (opsional)')
        .setRequired(false)
        .setMaxLength(300),
    ),
  async execute(interaction) {
    const query = interaction.options.getString('query')?.trim() ?? '';
    let videoUrl = null;

    if (query) {
      if (/^https?:\/\//i.test(query)) {
        videoUrl = query;
      } else {
        try {
          const results = await withTimeout(searchSfm(query, 1), 2500);
          if (results?.[0]) videoUrl = directMediaUrl(results[0]);
        } catch {
          videoUrl = null;
        }
      }
    }

    const apiBase = process.env.ACTIVITY_API_URL?.replace(/\/+$/, '');
    if (videoUrl && apiBase) {
      try {
        await withTimeout(
          fetch(`${apiBase}/api/nobar`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ room: interaction.channelId, videoUrl, playing: false, position: 0 }),
          }),
          5000,
        );
      } catch (error) {
        console.warn(`nobar: seed state gagal (${error.message}), activity tetap dibuka`);
      }
    }

    try {
      await interaction.launchActivity();
    } catch (error) {
      console.error('nobar: launchActivity gagal:', error.message);
      await interaction
        .reply({
          content: 'activity nobar belum bisa dibuka. pastikan Activities sudah di-enable di Developer Portal (lihat ACTIVITY.md).',
          flags: MessageFlags.Ephemeral,
        })
        .catch(() => {});
    }
  },
};
