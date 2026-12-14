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
| `/nobar`     | Buka layar nobar (Activity)      |
| `/nobarlatest` | Jelajahi katalog terbaru      |
| `/nobarsearch` | Cari film/series             |
| `/nobarstop` | Hentikan satu sesi nobar        |
| `/nobarlist` | Daftar sesi nobar aktif         |
| `/nobarinfo` | Detail satu sesi nobar          |

## Nobar (Midnight Cinema)

Nobar = nonton bareng dengan satu sesi per voice channel. Beberapa sesi bisa
jalan bersamaan di voice channel berbeda tanpa saling mengganggu.

| Command | Fungsi |
| --- | --- |
| `/nobar [query]` | Buka layar nobar (Discord Activity) di channel ini |
| `/nobarlatest` | Jelajahi film/series terbaru dari katalog |
| `/nobarsearch` | Cari judul + pilihan kategori (film/series/semua), hasil berhalaman |
| `/nobarstop` | Hentikan **satu** sesi pilihan (opsi `sesi`/`voice`, atau menu pilih) |
| `/nobarlist` | Semua sesi aktif di server + id sesi |
| `/nobarinfo` | Host, judul, voice, peserta, durasi, status |

Katalog diambil dari REST API LK21 (`LK21_API_BASE`, default
`https://restapi-base.vercel.app/api/lk21`) lewat `src/lk21/api.js`:
`/latest`, `/search`, dan `/detail`. Detail memperlihatkan metadata
(judul, tahun, genre, negara, sutradara, daftar episode, poster, …)
plus pilihan episode (series) dan pilihan server streaming dari
respons API.

**Alur streaming:** pencarian/latest → detail → pilih episode
(series) → pilih server → klik **Mulai Nobar**. Handler tombol itu
satu-satunya pemanggil `/api/lk21/stream?url={url}&server={server}`
(tidak ada panggilan otomatis saat katalog/detail dirender). Hasilnya
(`proxy_hls`, yaitu `/api/lk21/hls?u={hls_url}&s={signature}` di
origin API) di-seed sebagai URL playlist ke room Activity sesi ini,
dengan `/api/lk21/play?url={url}&server={server}` sebagai fallback
sekali bila playlist utama gagal di player. URL HLS + signature
tidak disimpan di file sesi.

**Pemutaran:** Discord voice channel tidak bisa memutar video, dan
bot tidak mengklaim bisa. Layar nobar adalah Discord Activity
(`activity/index.html`): playlist HLS diputar dengan hls.js (CDN;
native di Safari), file langsung mp4/webm diputar apa adanya.
Play/pause/seek disinkronkan antar-peserta lewat state room di
`api/nobar.js` (polling 1,5 detik + koreksi drift > 4 detik; posisi berkala
hanya diposting leader sinkron, bukan semua client) —
cukup untuk nobar santai, bukan sinkronisasi frame-perfect.
Segmen HLS wajib lewat `proxy_hls`: segmen direct dari upstream
tidak membawa header CORS sehingga terblokir di browser.

**Catatan server:** kegagalan per-server diteruskan apa adanya.
Saat probing terakhir, server `p2p` menjawab normal sedangkan
`cast`/`hydrax` menjawab 502 dari API — panel menampilkan error
API dan menyediakan pilihan server lain untuk retry pada sesi yang
sama, bukan diam-diam mengganti server.

**State sesi** disimpan di `data/nobar-sessions.json` supaya `/nobarlist`,
`/nobarinfo`, dan `/nobarstop` tetap mengenali sesi setelah bot restart
(override path: `NOBAR_STATE_FILE`, matikan: `NOBAR_STATE_DISABLE_PERSIST=1`).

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
│   ├── events/                # Handler event (ready, interactionCreate, …)
│   └── lk21/                  # Nobar: API katalog, sesi, embed, tombol
├── test/                      # Unit test (node --test)
├── activity/                  # Frontend Discord Activity nobar
├── api/                       # Vercel functions (state nobar, token)
├── .env.example
└── package.json
```

## Testing

```bash
npm test
```

Menjalankan unit test `node:test` untuk klien API katalog (normalisasi,
timeout, error, cache), klien `/stream` + `/play`, registry sesi
(multi-sesi, persistensi restart, isolasi stop), penghentian sesi,
dan alur tombol lengkap (latest/search → detail → episode/server →
`/stream` hanya setelah Mulai Nobar, retry server setelah 502).
