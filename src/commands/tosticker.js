import { AttachmentBuilder, MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import sharp from 'sharp';

const MAX_SOURCE_BYTES = 10 * 1024 * 1024;
const MAX_STICKER_BYTES = 500 * 1024;
const SIZES = [320, 256, 192];

function cleanStickerName(raw) {
  const cleaned = String(raw ?? '')
    .replace(/[^\p{L}\p{N} _-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 30);
  return cleaned.length >= 2 ? cleaned : 'sticker';
}

// Convert gambar sumber apa pun menjadi PNG stiker Discord:
// persegi (cover, tengah), maks 320x320, maks ~500KB.
async function toStickerPng(sourceBuffer) {
  let lastError = null;
  for (const size of SIZES) {
    try {
      const png = await sharp(sourceBuffer)
        .rotate()
        .resize(size, size, { fit: 'cover', position: 'centre' })
        .png({ compressionLevel: 9, adaptiveFiltering: true })
        .toBuffer();
      if (png.length <= MAX_STICKER_BYTES) return png;
      lastError = new Error(`hasil ${Math.round(png.length / 1024)}KB masih melebihi batas stiker`);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError ?? new Error('gambar gagal dikonversi');
}

async function fetchSourceBytes(interaction) {
  const attachment = interaction.options.getAttachment('image');
  if (attachment) {
    if (!attachment.contentType?.startsWith('image/')) {
      throw new Error('lampiran bukan gambar');
    }
    if (attachment.size > MAX_SOURCE_BYTES) {
      throw new Error('gambar melebihi 10MB');
    }
    const res = await fetch(attachment.url, { signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new Error(`gagal mengunduh lampiran (HTTP ${res.status})`);
    return Buffer.from(await res.arrayBuffer());
  }

  const url = interaction.options.getString('url');
  if (url) {
    let parsed;
    try { parsed = new URL(url); } catch { throw new Error('url tidak valid'); }
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      throw new Error('url harus http/https');
    }
    const res = await fetch(parsed.href, { signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new Error(`gagal mengunduh gambar (HTTP ${res.status})`);
    const type = res.headers.get('content-type') ?? '';
    if (type && !type.startsWith('image/')) throw new Error('url bukan gambar');
    const declared = Number(res.headers.get('content-length') ?? 0);
    if (declared > MAX_SOURCE_BYTES) throw new Error('gambar melebihi 10MB');
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_SOURCE_BYTES) throw new Error('gambar melebihi 10MB');
    return buf;
  }

  throw new Error('lampirkan gambar atau isi url dulu ya');
}

export default {
  data: new SlashCommandBuilder()
    .setName('tosticker')
    .setDescription('jadikan gambar stiker server')
    .addAttachmentOption((option) =>
      option.setName('image').setDescription('gambar yang mau dijadikan stiker').setRequired(false),
    )
    .addStringOption((option) =>
      option.setName('url').setDescription('atau URL gambar langsung').setRequired(false),
    )
    .addStringOption((option) =>
      option
        .setName('nama')
        .setDescription('nama stiker (default: sticker)')
        .setRequired(false)
        .setMaxLength(30),
    ),
  async execute(interaction) {
    if (!interaction.inGuild()) {
      return interaction.reply({
        content: 'stiker hanya bisa dibuat di dalam server.',
        flags: MessageFlags.Ephemeral,
      });
    }

    await interaction.deferReply();
    const fail = (payload) =>
      interaction.editReply(typeof payload === 'string' ? { content: payload } : payload);

    let png;
    try {
      const source = await fetchSourceBytes(interaction);
      png = await toStickerPng(source);
    } catch (error) {
      return fail(`❌ gagal membuat stiker: ${error.message}`);
    }

    const file = new AttachmentBuilder(png, { name: 'stiker.png' });
    const canManage = interaction.guild.members.me?.permissions.has(PermissionFlagsBits.ManageGuildExpressions) ?? false;
    if (!canManage) {
      return fail({
        content: '⚠️ bot tidak punya izin **Kelola Ekspresi** di server ini, jadi stiker tidak bisa disimpan — tapi gambar hasil konversinya ada di bawah:',
        files: [file],
      });
    }

    const name = cleanStickerName(interaction.options.getString('nama'));
    try {
      const sticker = await interaction.guild.stickers.create({
        file: png,
        name,
        tags: '✨',
        description: `dibuat oleh ${interaction.user.username}`,
        reason: `stiker oleh ${interaction.user.id}`,
      });
      // Balas dengan pesannya stikernya langsung (bukan lampiran PNG),
      // supaya terasa benar-benar jadi stiker di chat.
      return fail({
        content: `✅ stiker **${sticker.name}** berhasil dibuat!`,
        stickers: [sticker.id],
      });
    } catch (error) {
      const hint = /slot|full|maximum/i.test(error.message ?? '')
        ? ' (slot stiker server penuh — host server perlu upgrade boost)'
        : '';
      return fail({
        content: `❌ stiker gagal disimpan${hint}: ${error.message}. Gambar hasil konversinya tetap saya lampirkan:`,
        files: [file],
      });
    }
  },
};
