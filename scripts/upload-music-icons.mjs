import 'dotenv/config';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import sharp from 'sharp';

const api = 'https://discord.com/api/v10';
const headers = { Authorization: `Bot ${process.env.DISCORD_TOKEN}` };
const GUILD_ID = process.env.GUILD_ID ?? '1581245871302119518';

const ICONS = [
  {
    env: 'CX_EMOJI_SKIP',
    name: 'cxskip',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path d="M26 28 L52 50 L26 72 Z" fill="#fff" stroke="#fff" stroke-width="7" stroke-linejoin="round"/><rect x="62" y="25" width="12" height="50" rx="5" fill="#fff"/></svg>`,
  },
  {
    env: 'CX_EMOJI_PAUSE',
    name: 'cxpause',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect x="29" y="25" width="13" height="50" rx="5" fill="#fff"/><rect x="58" y="25" width="13" height="50" rx="5" fill="#fff"/></svg>`,
  },
  {
    env: 'CX_EMOJI_PLAY',
    name: 'cxplay',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path d="M38 27 L73 50 L38 73 Z" fill="#fff" stroke="#fff" stroke-width="8" stroke-linejoin="round"/></svg>`,
  },
  {
    env: 'CX_EMOJI_LOOP',
    name: 'cxloop',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><g stroke="#fff" stroke-width="10" fill="none" stroke-linecap="round"><path d="M25 37 H65"/><path d="M75 63 H35"/></g><path d="M79 37 L61 25 L61 49 Z" fill="#fff" stroke="#fff" stroke-width="5" stroke-linejoin="round"/><path d="M21 63 L39 51 L39 75 Z" fill="#fff" stroke="#fff" stroke-width="5" stroke-linejoin="round"/></svg>`,
  },
  {
    env: 'CX_EMOJI_QUEUE',
    name: 'cxqueue',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><g fill="#fff"><circle cx="27" cy="28" r="6.5"/><circle cx="27" cy="50" r="6.5"/><circle cx="27" cy="72" r="6.5"/><rect x="44" y="22.5" width="38" height="11" rx="5.5"/><rect x="44" y="44.5" width="38" height="11" rx="5.5"/><rect x="44" y="66.5" width="38" height="11" rx="5.5"/></g></svg>`,
  },
  {
    env: 'CX_EMOJI_STOP',
    name: 'cxstop',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect x="28" y="28" width="44" height="44" rx="8" fill="#fff"/></svg>`,
  },
  {
    env: 'CX_EMOJI_BACK10',
    name: 'cxback10',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path d="M62 28 L38 50 L62 72 Z" fill="#fff" stroke="#fff" stroke-width="7" stroke-linejoin="round"/><path d="M38 28 L14 50 L38 72 Z" fill="#fff" stroke="#fff" stroke-width="7" stroke-linejoin="round"/></svg>`,
  },
  {
    env: 'CX_EMOJI_FWD10',
    name: 'cxfwd10',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path d="M38 28 L62 50 L38 72 Z" fill="#fff" stroke="#fff" stroke-width="7" stroke-linejoin="round"/><path d="M62 28 L86 50 L62 72 Z" fill="#fff" stroke="#fff" stroke-width="7" stroke-linejoin="round"/></svg>`,
  },
  {
    env: 'CX_EMOJI_BACK30',
    name: 'cxback30',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path d="M32 28 L14 50 L32 72 Z" fill="#fff" stroke="#fff" stroke-width="5" stroke-linejoin="round"/><path d="M56 28 L38 50 L56 72 Z" fill="#fff" stroke="#fff" stroke-width="5" stroke-linejoin="round"/><path d="M80 28 L62 50 L80 72 Z" fill="#fff" stroke="#fff" stroke-width="5" stroke-linejoin="round"/></svg>`,
  },
  {
    env: 'CX_EMOJI_FWD30',
    name: 'cxfwd30',
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path d="M20 28 L38 50 L20 72 Z" fill="#fff" stroke="#fff" stroke-width="5" stroke-linejoin="round"/><path d="M44 28 L62 50 L44 72 Z" fill="#fff" stroke="#fff" stroke-width="5" stroke-linejoin="round"/><path d="M68 28 L86 50 L68 72 Z" fill="#fff" stroke="#fff" stroke-width="5" stroke-linejoin="round"/></svg>`,
  },
];

const existingRes = await fetch(`${api}/guilds/${GUILD_ID}/emojis`, { headers });
if (!existingRes.ok) {
  console.error(`Gagal ambil daftar emoji: ${existingRes.status} ${await existingRes.text()}`);
  process.exit(1);
}
const existing = new Map((await existingRes.json()).map((e) => [e.name, e.id]));

// Hapus versi lama dulu supaya artwork baru (HD) yang terpakai
for (const icon of ICONS) {
  const oldId = existing.get(icon.name);
  if (oldId) {
    await fetch(`${api}/guilds/${GUILD_ID}/emojis/${oldId}`, { method: 'DELETE', headers });
    console.log(`🗑️  ${icon.name} lama dihapus (${oldId})`);
  }
}

const ids = {};
for (const icon of ICONS) {
  const png = await sharp(Buffer.from(icon.svg)).resize(256, 256).png().toBuffer();
  const res = await fetch(`${api}/guilds/${GUILD_ID}/emojis`, {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: icon.name, image: `data:image/png;base64,${png.toString('base64')}` }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error(`❌ Upload ${icon.name} gagal: ${res.status} ${body.message ?? ''}`);
    process.exit(1);
  }
  ids[icon.env] = body.id;
  console.log(`✅ ${icon.name} terupload (${body.id})`);
}

let envContent = existsSync('.env') ? readFileSync('.env', 'utf8') : '';
for (const [key, value] of Object.entries(ids)) {
  const pattern = new RegExp(`^${key}=.*$`, 'm');
  envContent = pattern.test(envContent)
    ? envContent.replace(pattern, `${key}=${value}`)
    : `${envContent.trimEnd()}\n${key}=${value}\n`;
}
writeFileSync('.env', envContent);
console.log('\nID emoji tersimpan ke .env:');
for (const [key, value] of Object.entries(ids)) console.log(`  ${key}=${value}`);
