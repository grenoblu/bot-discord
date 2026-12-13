import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import { directMediaUrl, searchSfm } from '../nsfw/sfm.js';

// ApplicationFlags.Embedded (discord-api-types)
const EMBEDDED_FLAG = 131072;
let flagsCache = { at: 0, embedded: null };

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms)),
  ]);
}

// Cek flag EMBEDDED di app (Activities sudah di-enable di Developer Portal apa belum).
// Di-cache 5 menit. Gagal cek -> null (perlakukan sebagai "coba launch saja").
async function checkEmbedded(interaction) {
  const now = Date.now();
  if (flagsCache.embedded !== null && now - flagsCache.at < 5 * 60 * 1000) return flagsCache.embedded;
  try {
    const app = await interaction.client.rest.get(`/applications/${interaction.client.user.id}`);
    const embedded = Boolean((app.flags ?? 0) & EMBEDDED_FLAG);
    flagsCache = { at: now, embedded };
    return embedded;
  } catch {
    return null;
  }
}

/**
 * /nobar — buka Discord Activity nonton bareng di channel ini.
 * Query opsional: URL video langsung, atau kata kunci SFM (hasil pertama dipakai).
 * Room sinkronisasi = channelId, state di-seed ke backend activity (Vercel)
 * sebelum activity dibuka supaya semua peserta mulai dari video + posisi 0.
 * Semua langkah sebelum launchActivity dijaga tetap jauh di bawah batas ack 3 detik:
 * cek flag (REST cepat, di-cache), search maks 1,2 detik, seed tidak di-await.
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
    const embedded = await checkEmbedded(interaction);
    if (embedded === false) {
      return interaction.reply({
        content:
          'activity nobar belum aktif — app ini belum enable Activities di Developer Portal. ' +
          'Yang punya app buka discord.com/developers/applications → Cx Corps → Activities → Enable, ' +
          'lalu set URL Mappings `proxy` ke domain Vercel (detail di ACTIVITY.md).',
        flags: MessageFlags.Ephemeral,
      });
    }

    const query = interaction.options.getString('query')?.trim() ?? '';
    let videoUrl = null;

    if (query) {
      if (/^https?:\/\//i.test(query)) {
        videoUrl = query;
      } else {
        try {
          const results = await withTimeout(searchSfm(query, 1), 1200);
          if (results?.[0]) videoUrl = directMediaUrl(results[0]);
        } catch {
          videoUrl = null;
        }
      }
    }

    let launchResponse = null;
    try {
      launchResponse = await interaction.launchActivity({ withResponse: true });
    } catch (error) {
      console.error('nobar: launchActivity gagal:', error.message);
      await interaction
        .reply({
          content:
            'activity nobar belum bisa dibuka (biasanya karena Activities belum di-enable di Developer Portal — lihat ACTIVITY.md).',
          flags: MessageFlags.Ephemeral,
        })
        .catch(() => {});
      return;
    }

    // Seed ke kedua kandidat room: channelId (dipakai client desktop) dan
    // instanceId activity (dipakai client yang channelId-nya kosong, mis. Android).
    // Tidak di-await: frontend polling tiap 1,5 detik akan menangkap seed ini.
    const apiBase = process.env.ACTIVITY_API_URL?.replace(/\/+$/, '');
    if (videoUrl && apiBase) {
      const instanceId = launchResponse?.resource?.activityInstance?.id;
      const seedRooms = [...new Set([interaction.channelId, instanceId].filter(Boolean))];
      for (const room of seedRooms) {
        fetch(`${apiBase}/api/nobar`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ room, videoUrl, playing: true, position: 0 }),
          signal: AbortSignal.timeout(5000),
        }).catch((error) => console.warn(`nobar: seed state gagal (${error.message})`));
      }
    }
  },
};
