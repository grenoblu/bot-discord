import { ChannelType, MessageFlags, SlashCommandBuilder } from 'discord.js';
import {
  SessionStatus,
  addRooms,
  createSession,
  markLive,
  sessionTitleText,
} from '../lk21/sessions.js';

// ApplicationFlags.Embedded (discord-api-types)
const EMBEDDED_FLAG = 131072;
let flagsCache = { at: 0, embedded: null };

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
 * Query opsional: URL video langsung (mp4/webm) yang langsung ter-seed,
 * atau teks biasa yang dipakai sebagai judul sesi. Launch dilakukan DULUAN
 * (ack <3 detik); seed state jalan di background sesudahnya — frontend
 * polling tiap 1,5 detik akan menangkapnya begitu tiba. Tanpa query, state
 * room dikosongkan supaya video sesi lama tidak ikut tampil.
 * Room di-seed ke dua kandidat: channelId dan instanceId activity.
 */
export default {
  data: new SlashCommandBuilder()
    .setName('nobar')
    .setDescription('nonton bareng via Activity (Discord)')
    .addStringOption((option) =>
      option
        .setName('query')
        .setDescription('URL video langsung (mp4/webm) atau judul sesi (opsional)')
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

    const apiBase = process.env.ACTIVITY_API_URL?.replace(/\/+$/, '');
    if (!apiBase) return;

    const instanceId = launchResponse?.resource?.activityInstance?.id;
    // Cadangan guild:guildId — channelId bisa kosong di client Android dan
    // instanceId bisa beda kalau participant masuk lewat jalur lain, tapi
    // guild_id selalu ada di URL frame activity.
    const seedRooms = [...new Set([
      interaction.channelId,
      instanceId,
      interaction.guildId ? `guild:${interaction.guildId}` : null,
    ].filter(Boolean))];
    const query = interaction.options.getString('query')?.trim() ?? '';

    // Catat sesi untuk /nobarlist + /nobarinfo (isolasi per voice channel).
    // Kalau di voice yang sama sudah ada sesi lobby dari katalog LK21,
    // /nobar ini yang menghidupkan layarnya — host/judul sesi tidak ditimpa.
    let sessionTitle = 'Sesi nobar Activity';
    let registeredSession = null;
    let conflictExisting = false;
    if (interaction.guildId) {
      const voiceChannelId = interaction.member?.voice?.channelId
        ?? (interaction.channel?.type === ChannelType.GuildVoice ? interaction.channelId : null);
      sessionTitle = !query
        ? 'Sesi nobar Activity'
        : /^https?:\/\//i.test(query)
          ? 'Video dari URL pilihan'
          : query;
      const created = createSession({
        guildId: interaction.guildId,
        voiceChannelId,
        textChannelId: interaction.channelId,
        hostId: interaction.user.id,
        title: sessionTitle,
        kind: 'activity',
      });
      registeredSession = created.session;
      if (created.conflict) {
        conflictExisting = true;
        addRooms(registeredSession, seedRooms);
        if (registeredSession.status === SessionStatus.LOBBY) {
          markLive(registeredSession, { instanceId, rooms: seedRooms });
        }
      } else {
        markLive(registeredSession, { instanceId, rooms: seedRooms });
      }
    }
    const baseTitle = registeredSession ? sessionTitleText(registeredSession) : sessionTitle;

    // Background: resolve video lalu seed/clear kedua room. Tidak di-await
    // supaya tidak menabrak batas ack interaction.
    (async () => {
      // Hanya URL langsung yang bisa di-seed sebagai video. Teks biasa =
      // judul sesi saja; pemutaran dilakukan dari daftar film di Activity
      // atau URL yang ditempel peserta di sana.
      const videoUrl = /^https?:\/\//i.test(query) ? query : null;
      // Sesi yang sudah tercatat (mis. LK21 yang stream-nya sudah
      // di-seed tombol "Mulai Nobar" / klik sesi dari katalog): membuka
      // layar lewat /nobar TANPA URL langsung tidak boleh mengosongkan
      // state room itu — judul/stream sesi tetap apa adanya.
      if (conflictExisting && !videoUrl) return;
      for (const room of seedRooms) {
        try {
          await fetch(`${apiBase}/api/nobar`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              room,
              videoUrl: videoUrl ?? '',
              playing: Boolean(videoUrl),
              position: 0,
              stopped: false,
              hostId: interaction.user.id,
              title: baseTitle,
            }),
            signal: AbortSignal.timeout(20000),
          });
        } catch (error) {
          console.warn(`nobar: seed state gagal (${error.message})`);
        }
      }
    })().catch(() => {});
  },
};
