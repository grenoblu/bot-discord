import 'dotenv/config';
import { REST, Routes } from 'discord.js';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const { DISCORD_TOKEN, CLIENT_ID, GUILD_ID } = process.env;

if (!DISCORD_TOKEN || !CLIENT_ID) {
  console.error('❌ Isi DISCORD_TOKEN dan CLIENT_ID di file .env dulu.');
  process.exit(1);
}

const commands = [];
const commandsPath = path.join(__dirname, 'commands');
for (const file of readdirSync(commandsPath).filter((f) => f.endsWith('.js'))) {
  const command = (await import(pathToFileURL(path.join(commandsPath, file)).href)).default;
  commands.push(command.data.toJSON());
}

const rest = new REST().setToken(DISCORD_TOKEN);

try {
  console.log(`📡 Mendaftarkan ${commands.length} slash command...`);
  const route = GUILD_ID
    ? Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID)
    : Routes.applicationCommands(CLIENT_ID);
  // App dengan Activities punya Entry Point command bawaan Discord ("Launch")
  // yang tidak boleh hilang dalam bulk update (error 50240) — pertahankan apa adanya.
  const existing = await rest.get(route).catch(() => []);
  const entryPoints = (Array.isArray(existing) ? existing : []).filter((c) => c.handler === 2);
  if (entryPoints.length) console.log(`📌 Mempertahankan ${entryPoints.length} Entry Point command bawaan Discord.`);
  const data = await rest.put(route, { body: [...commands, ...entryPoints] });
  console.log(
    `✅ ${data.length} slash command terdaftar ${GUILD_ID ? `di guild ${GUILD_ID}` : 'secara global (bisa butuh ±1 jam sampai muncul)'}.`,
  );
} catch (error) {
  console.error('❌ Gagal mendaftarkan command:', error);
  process.exit(1);
}
