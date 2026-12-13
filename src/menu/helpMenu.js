import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } from 'discord.js';

const VERSION = '0.1.0';
const MENU1_IMAGE = 'https://i.pinimg.com/736x/ef/08/49/ef08491c6b1baccac481ff470cc987a8.jpg';
const MENU1_THUMBNAIL = 'https://i.pinimg.com/736x/77/ac/c2/77acc210d0cad894656d4d6467adace9.jpg';
const LIST_MENU_IMAGE = 'https://i.pinimg.com/736x/30/b0/01/30b001f5ef924faaefb81f33d03a3364.jpg';
let developerName = null;

async function getDeveloperName(client) {
  if (developerName) return developerName;
  try {
    const app = await client.application?.fetch();
    developerName = app?.owner?.username ?? 'cx corps';
  } catch {
    developerName = 'cx corps';
  }
  return developerName;
}

export async function buildMainMenu(client, username) {
  const dev = await getDeveloperName(client);
  const description = [
    `>— Ola' ${username} ‹🪐› 私はCxCorpsスクリプトバージョン${VERSION}です`,
    '',
    '**《 ✱ ━━━━━━━━━━━━━━━━━━━━━ 〉**',
    `**⥏ 𝘋𝘦𝘷𝘦𝘭𝘰𝘱𝘦𝘳 : @${dev}**`,
    `**⥏ 𝘝𝘦𝘳𝘴𝘪𝘰𝘯 : ${VERSION}**`,
    '**⥏ 𝘓𝘪𝘣𝘢𝘳𝘺 : discord.js**',
    '',
    '> ♮ Please Select The Button Below.',
    '',
    '**© Cx Corps - 2026**',
  ].join('\n');

  const embed = new EmbedBuilder()
    .setColor(0x5865f2)
    .setDescription(description)
    .setImage(MENU1_IMAGE)
    .setThumbnail(MENU1_THUMBNAIL);
  return embed;
}

export function buildAllMenuRow() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('menu:all').setEmoji('🍁').setStyle(ButtonStyle.Primary),
  );
}

export function buildBackRow() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('menu:back').setEmoji('❄️').setStyle(ButtonStyle.Primary),
  );
}

const GROUPS = [
  { title: 'Musik', names: ['play', 'skip', 'stop'] },
  { title: 'Info', names: ['ping', 'help', 'serverinfo', 'userinfo'] },
  { title: 'Media', names: ['rule34', 'sfm', 'nobar', 'nobarstop'] },
];

export function buildListEmbed(client) {
  const lines = ['> **‹🍁› : R A N D O M M E N U**', ''];
  for (const name of GROUPS.flatMap((g) => g.names)) {
    const cmd = client.commands.get(name);
    if (cmd) lines.push(`***﹝▢ /${cmd.data.name}*** — ${cmd.data.description}`);
  }
  lines.push('', '> **© Cx Corps V0.1.0 - 2026**');
  return new EmbedBuilder()
    .setColor(0x5865f2)
    .setDescription(lines.join('\n'))
    .setImage(MENU1_IMAGE)
    .setThumbnail(LIST_MENU_IMAGE);
}

export async function handleMenuButton(interaction) {
  if (interaction.customId === 'menu:all') {
    await interaction.update({ embeds: [buildListEmbed(interaction.client)], components: [buildBackRow()] });
  } else if (interaction.customId === 'menu:back') {
    const embed = await buildMainMenu(interaction.client, interaction.user.username);
    await interaction.update({ embeds: [embed], components: [buildAllMenuRow()] });
  }
}
