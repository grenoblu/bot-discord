import 'dotenv/config';
import { Client, Collection, GatewayIntentBits } from 'discord.js';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

if (!process.env.DISCORD_TOKEN) {
  console.error('❌ DISCORD_TOKEN belum diisi. Salin .env.example menjadi .env lalu isi tokennya.');
  process.exit(1);
}

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates],
});
client.commands = new Collection();

// Muat semua slash command dari src/commands
const commandsPath = path.join(__dirname, 'commands');
for (const file of readdirSync(commandsPath).filter((f) => f.endsWith('.js'))) {
  const command = (await import(pathToFileURL(path.join(commandsPath, file)).href)).default;
  if ('data' in command && 'execute' in command) {
    client.commands.set(command.data.name, command);
  } else {
    console.warn(`⚠️ Command ${file} tidak punya properti "data" atau "execute", dilewati.`);
  }
}

// Muat semua event dari src/events
const eventsPath = path.join(__dirname, 'events');
for (const file of readdirSync(eventsPath).filter((f) => f.endsWith('.js'))) {
  const event = (await import(pathToFileURL(path.join(eventsPath, file)).href)).default;
  if (event.once) {
    client.once(event.name, (...args) => event.execute(...args));
  } else {
    client.on(event.name, (...args) => event.execute(...args));
  }
}

client.on('error', (error) => console.error('❌ Client error:', error));

// Debug sementara: pantau paket voice dari gateway
client.on('raw', (packet) => {
  if (packet.t === 'VOICE_STATE_UPDATE' || packet.t === 'VOICE_SERVER_UPDATE') {
    console.log(`📡 Gateway ${packet.t}: ${JSON.stringify(packet.d).slice(0, 300)}`);
  }
});

process.on('unhandledRejection', (error) => console.error('❌ Unhandled rejection:', error));

client.login(process.env.DISCORD_TOKEN);
