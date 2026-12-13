import { MessageFlags } from 'discord.js';
import { getQueue, parseSeekTarget, refreshNowPlaying, seekTo, skipTrack, stopAll, togglePause } from './manager.js';

export async function handleMusicButton(interaction) {
  const action = interaction.customId.slice('music:'.length);
  const queue = getQueue(interaction.guildId);
  const botChannelId = queue.connection?.joinConfig?.channelId;

  if (!botChannelId || interaction.member?.voice?.channelId !== botChannelId) {
    return interaction.reply({
      content: 'masuk vc yang sama dulu ya',
      flags: MessageFlags.Ephemeral,
    });
  }

  if (action === 'skip') {
    if (!skipTrack(interaction.guildId)) {
      return interaction.reply({ content: 'ga ada lagu yang muter', flags: MessageFlags.Ephemeral });
    }
    return interaction.reply({ content: 'di-skip', flags: MessageFlags.Ephemeral });
  }

  // Ack dulu, kerja belakangan: interaction harus dibalas <3 detik,
  // refreshNowPlaying (edit pesan) bisa lambat/kena rate-limit.
  if (action === 'pause') {
    const result = togglePause(interaction.guildId);
    if (!result) {
      return interaction.reply({ content: 'ga bisa di-pause sekarang', flags: MessageFlags.Ephemeral });
    }
    await interaction.reply({
      content: result === 'paused' ? 'di-pause' : 'lanjut lagi',
      flags: MessageFlags.Ephemeral,
    });
    return refreshNowPlaying(interaction.guildId);
  }

  if (action === 'loop') {
    queue.loop = !queue.loop;
    await interaction.reply({
      content: queue.loop ? 'loop lagu ini nyala' : 'loop mati',
      flags: MessageFlags.Ephemeral,
    });
    return refreshNowPlaying(interaction.guildId);
  }

  if (action === 'queue') {
    const lines = [];
    if (queue.current) lines.push(`**${queue.current.title}** lagi muter`);
    queue.tracks.forEach((track, i) => lines.push(`${i + 1}. ${track.title}`));
    return interaction.reply({
      content: lines.length ? lines.join('\n').slice(0, 1800) : 'antrian kosong',
      flags: MessageFlags.Ephemeral,
    });
  }

  const seekDeltas = { seekback: '-10', seekfwd: '+10', seekback30: '-30', seekfwd30: '+30' };
  if (seekDeltas[action]) {
    if (!queue.current) {
      return interaction.reply({ content: 'ga ada lagu yang muter', flags: MessageFlags.Ephemeral });
    }
    const input = seekDeltas[action];
    const target = parseSeekTarget(input, queue);
    await interaction.reply({
      content: `${input.startsWith('-') ? 'mundur' : 'maju'} ${Math.abs(Number(input))} detik`,
      flags: MessageFlags.Ephemeral,
    });
    seekTo(interaction.guildId, target).catch((error) => console.error('seek gagal:', error.message));
    return;
  }

  if (action === 'stop') {
    stopAll(interaction.guildId);
    return interaction.reply({ content: 'udah stop, bot keluar vc', flags: MessageFlags.Ephemeral });
  }
}
