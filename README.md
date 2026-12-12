# 🤖 Cx Corps

Bot Discord modular berbasis [discord.js v14](https://discord.js.org) dengan slash command.

## Fitur bawaan

| Command      | Fungsi                          |
| ------------ | ------------------------------- |
| `/ping`      | Cek latensi bot                 |
| `/serverinfo`| Info server (member, pemilik, …) |
| `/userinfo`  | Info user (akun, join date, …)   |
| `/help`      | Daftar command                  |
| `/play`      | Putar musik di voice channel    |
| `/skip`      | Lewati lagu                     |
| `/stop`      | Stop musik & keluar dari voice  |
| `/rule34`    | Cari gambar rule34              |
| `/sfm`       | Cari video sfm                  |

## Musik

`/play` memutar audio di voice channel memakai `@discordjs/voice` + `ffmpeg-static`.

- Binary **yt-dlp** dibutuhkan di `bin/yt-dlp.exe` (tidak ikut git). Download dari
  [yt-dlp releases](https://github.com/yt-dlp/yt-dlp/releases/latest) kalau belum ada:
  `Invoke-WebRequest "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe" -OutFile "bin/yt-dlp.exe"`
- Bot butuh permission **Connect** + **Speak** di voice channel.
- Kamu harus join voice channel dulu sebelum memakai `/play`.

## Persiapan

1. Buat aplikasi di [Discord Developer Portal](https://discord.com/developers/applications):
   - **New Application** → beri nama.
   - Tab **Bot** → **Reset Token** → salin tokennya.
   - Tab **General Information** → salin **Application ID**.
2. Undang bot ke server dengan URL berikut (ganti `APP_ID`):

   ```
   https://discord.com/oauth2/authorize?client_id=APP_ID&scope=bot%20applications.commands&permissions=2048
   ```

   `permissions=2048` = Send Messages. Tambah permission lain sesuai kebutuhan.

## Instalasi

```bash
npm install
```

Lalu salin `.env.example` menjadi `.env` dan isi:

```env
DISCORD_TOKEN=token_bot_kamu
CLIENT_ID=application_id_kamu
# GUILD_ID=id_server_untuk_deploy_instan   (opsional)
```

> 💡 Dengan `GUILD_ID`, slash command langsung muncul. Tanpa itu, command
> didaftarkan global dan bisa butuh ±1 jam sampai tersedia.

## Menjalankan

```bash
npm run deploy   # daftarkan slash command (sekali, atau tiap command berubah)
npm start        # jalankan bot
```

Mode development (auto-restart saat file berubah):

```bash
npm run dev
```

## Menambah command baru

Buat file baru di `src/commands/`, misalnya `src/commands/halo.js`:

```js
import { SlashCommandBuilder } from 'discord.js';

export default {
  data: new SlashCommandBuilder().setName('halo').setDescription('Sapa bot'),
  async execute(interaction) {
    await interaction.reply(`Halo, ${interaction.user.username}! 👋`);
  },
};
```

Command otomatis dimuat saat bot start. Setelah itu jalankan `npm run deploy` lagi.

## Struktur project

```
botdiscord/
├── src/
│   ├── index.js               # Entry point: load command & event, login
│   ├── deploy-commands.js      # Registrasi slash command
│   ├── commands/              # Satu file = satu slash command
│   └── events/                # Handler event (ready, interactionCreate, …)
├── .env.example
└── package.json
```
