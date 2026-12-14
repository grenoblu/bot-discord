import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, StringSelectMenuBuilder, StringSelectMenuOptionBuilder } from 'discord.js';
import os from 'node:os';

const MENU1_IMAGE = 'https://i.pinimg.com/736x/ef/08/49/ef08491c6b1baccac481ff470cc987a8.jpg';
const MENU1_THUMBNAIL = 'https://i.pinimg.com/736x/77/ac/c2/77acc210d0cad894656d4d6467adace9.jpg';
const LIST_MENU_IMAGE = 'https://i.pinimg.com/736x/30/b0/01/30b001f5ef924faaefb81f33d03a3364.jpg';
// Fallback bila fetch owner aplikasi gagal (id Discord owner bot).
const FALLBACK_OWNER = { username: 'cx corps', id: '1566661053709033549' };
let developer = null;

async function getDeveloper(client) {
  if (developer) return developer;
  try {
    const app = await client.application?.fetch();
    developer = app?.owner?.id
      ? { username: app.owner.username ?? 'cx corps', id: app.owner.id }
      : FALLBACK_OWNER;
  } catch {
    developer = FALLBACK_OWNER;
  }
  return developer;
}

function ownerUrl(id) {
  return `https://discord.com/users/${id}`;
}

function formatUptime(totalSeconds) {
  const s = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `${h}H ${m}M ${sec}S`;
}

function memoryUsagePercent() {
  const total = os.totalmem();
  if (!total) return 0;
  return Math.round((1 - os.freemem() / total) * 100);
}

function footerYear() {
  return new Date().getFullYear();
}

export async function buildMainMenu(client, username) {
  const pluginCount = client.commands?.size ?? 0;
  const description = [
    '**Cx Corps**',
    `Halo ${username}`,
    'Aku Adalah Cx Corps',
    '',
    '**⌜ System Info ⌟**',
    '',
    `**▧ Uptime :** ${formatUptime(process.uptime())}`,
    `**▧ OS :** ${process.platform}`,
    `**▧ Memory Usage :** ${memoryUsagePercent()}%`,
    `**▧ NodeJS Version :** ${process.version}`,
    `**▧ Plugin :** ${pluginCount}`,
    '',
    '**⌜ List Menu ⌟**',
    '',
    ...GROUPS.map((g) => `• Menu ${g.title}`),
    '',
    `**Example :** /menu ${GROUPS[0].title.toLowerCase()}`,
  ].join('\n');

  return new EmbedBuilder()
    .setColor(0x5865f2)
    .setDescription(description)
    .setFooter({ text: `Cx Corps — ${footerYear()}` })
    .setImage(MENU1_IMAGE)
    .setThumbnail(MENU1_THUMBNAIL);
}

function ownerButtonRow(devId) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setLabel('Owner')
      .setEmoji('👑')
      .setStyle(ButtonStyle.Link)
      .setURL(ownerUrl(devId)),
  );
}

function backRow() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId('menu:back')
      .setLabel('Back Menu Utama')
      .setEmoji('❄️')
      .setStyle(ButtonStyle.Primary),
  );
}

// Menu utama: dropdown pilihan kategori langsung (bukan tombol), Owner di bawahnya.
export async function buildMainRows(client) {
  const dev = await getDeveloper(client);
  return [categorySelectRow(), ownerButtonRow(dev.id)];
}

function categorySelectRow() {
  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId('menu:catselect')
      .setPlaceholder('Pilih kategori menu')
      .addOptions(
        GROUPS.map((group, index) =>
          new StringSelectMenuOptionBuilder()
            .setLabel(`Menu ${group.title}`)
            .setValue(String(index)),
        ),
      ),
  );
}

// Kompatibilitas nama lama (dipakai help.js sebelumya).
export const buildAllMenuRow = buildMainRows;
export const buildBackRow = async (client) => {
  const dev = await getDeveloper(client);
  return [backRow(), ownerButtonRow(dev.id)];
};

export const GROUPS = [
  { title: 'Musik', names: ['play', 'skip', 'stop'] },
  { title: 'Nobar', names: ['nobar', 'nobarlatest', 'nobarsearch', 'nobarlist', 'nobarinfo', 'nobarstop'] },
  { title: 'Info', names: ['ping', 'menu', 'serverinfo', 'userinfo'] },
  { title: 'Media', names: ['rule34', 'tosticker'] },
];

export function findGroupByName(name) {
  const needle = String(name ?? '').trim().toLowerCase().replace(/^menu\s*/, '');
  return GROUPS.findIndex((g) => g.title.toLowerCase() === needle);
}

export function buildListEmbed() {
  const lines = ['**⌜ List Menu ⌟**', ''];
  for (const group of GROUPS) lines.push(`• Menu ${group.title}`);
  lines.push('', `**Example :** /menu ${GROUPS[0].title.toLowerCase()}`);
  return new EmbedBuilder()
    .setColor(0x5865f2)
    .setDescription(lines.join('\n'))
    .setFooter({ text: `Cx Corps — ${footerYear()}` })
    .setImage(MENU1_IMAGE)
    .setThumbnail(LIST_MENU_IMAGE);
}

export async function buildListRows(client) {
  const dev = await getDeveloper(client);
  // Tanpa dropdown/tombol kecil per kategori: klik Pilih Kategori Menu
  // langsung menampilkan isi semua kategori (buildAllCategoriesEmbed).
  return [backRow(), ownerButtonRow(dev.id)];
}

// Semua kategori beserta isi command-nya dalam satu embed — tujuan
// langsung tombol Pilih Kategori Menu.
export function buildAllCategoriesEmbed(client) {
  const lines = ['**⌜ List Menu ⌟**', ''];
  for (const group of GROUPS) {
    lines.push(`**⌜ Menu ${group.title} ⌟**`, '');
    for (const name of group.names) {
      const cmd = client.commands?.get(name);
      if (cmd) lines.push(`› /${cmd.data.name} — ${cmd.data.description}`);
    }
    lines.push('');
  }
  while (lines[lines.length - 1] === '') lines.pop();
  return new EmbedBuilder()
    .setColor(0x5865f2)
    .setDescription(lines.join('\n'))
    .setFooter({ text: `Cx Corps — ${footerYear()}` })
    .setImage(MENU1_IMAGE)
    .setThumbnail(LIST_MENU_IMAGE);
}

export function buildCategoryEmbed(client, index) {
  const group = GROUPS[index] ?? GROUPS[0];
  const lines = [`**⌜ Menu ${group.title} ⌟**`, ''];
  for (const name of group.names) {
    const cmd = client.commands?.get(name);
    if (cmd) lines.push(`› /${cmd.data.name} — ${cmd.data.description}`);
  }
  return new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(`Menu ${group.title}`)
    .setDescription(lines.join('\n'))
    .setFooter({ text: `Cx Corps — ${footerYear()}` })
    .setImage(MENU1_IMAGE)
    .setThumbnail(LIST_MENU_IMAGE);
}

export async function buildCategoryRows(client) {
  const dev = await getDeveloper(client);
  return [backRow(), ownerButtonRow(dev.id)];
}

export async function handleMenuButton(interaction) {
  const client = interaction.client;
  // Log diagnostik: membuktikan instance ini yang menjawab klik menu/back.
  console.log(`[menu-button] ${interaction.customId} oleh ${interaction.user.username} di ${interaction.channelId ?? '-'}`);
  // Pilihan kategori dari select menu (dropdown List Menu).
  if (interaction.isStringSelectMenu?.()) {
    const index = Number(interaction.values?.[0]);
    if (!Number.isInteger(index) || index < 0 || index >= GROUPS.length) return;
    await interaction.update({
      embeds: [buildCategoryEmbed(client, index)],
      components: await buildCategoryRows(client),
    });
    return;
  }
  if (interaction.customId === 'menu:list' || interaction.customId === 'menu:all') {
    // Langsung tampilkan isi semua kategori — tanpa dropdown pilihan.
    await interaction.update({
      embeds: [buildAllCategoriesEmbed(client)],
      components: await buildListRows(client),
    });
  } else if (interaction.customId === 'menu:back') {
    const embed = await buildMainMenu(client, interaction.user.username);
    await interaction.update({ embeds: [embed], components: await buildMainRows(client) });
  } else if (interaction.customId.startsWith('menu:cat:')) {
    const index = Number(interaction.customId.slice('menu:cat:'.length));
    if (!Number.isInteger(index) || index < 0 || index >= GROUPS.length) {
      await interaction.update({
        embeds: [buildListEmbed()],
        components: await buildListRows(client),
      });
      return;
    }
    await interaction.update({
      embeds: [buildCategoryEmbed(client, index)],
      components: await buildCategoryRows(client),
    });
  }
}
