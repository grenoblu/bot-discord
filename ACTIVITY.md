# Nobar via Discord Activity

Fitur `/nobar` membuka **Discord Activity** (web app di dalam Discord) buat nonton bareng sinkron. Komponen:

| Komponen | Lokasi |
| --- | --- |
| Frontend activity (player HLS hls.js + file langsung + film berlisensi terbuka + sync polling) | `activity/index.html` (static, di-host Vercel) |
| Token exchange OAuth (`code` → `access_token`) | `api/token.js` (Vercel function) |
| State sinkronisasi per room (room = channelId) | `api/nobar.js` (Vercel function, memory) |
| Command bot `/nobar` (`LAUNCH_ACTIVITY` + seed video) | `src/commands/nobar.js` |

Alur: `/nobar [URL/query]` → bot seed state ke `api/nobar` → bot launch activity. Peserta di activity
poll state tiap 1,5 detik; play/pause/seek oleh siapa pun di activity di-POST balik jadi semua ikut,
komentar live per room (`api/nobar` action `comment`, dipoll 2,5 detik) tampil di panel chat Activity
dengan toast pop-up untuk komentar baru dari peserta lain; layout landscape menaruh komentar di
sidebar kanan video,
sedangkan posting posisi berkala hanya dilakukan leader sinkron (writer terakhir) supaya client
yang sedang buffering tidak menarik semua peserta loncat/pause sendiri.

**Streaming LK21 dari tombol katalog:** `/nobarlatest`/`/nobarsearch` → pilih judul → detail →
pilih episode (series) → pilih server → **Mulai Nobar**. Klik terakhir itu memanggil
`/api/lk21/stream?url={url}&server={server}` **sekali** (tidak ada panggilan otomatis), lalu bot
men-seed state room sesi ini dengan `videoUrl` = `proxy_hls` absolut
(`https://restapi-base.vercel.app/api/lk21/hls?u={hls_url}&s={signature}` — segmen direct upstream
tidak punya CORS, jadi jangan pakai `hls` direct mentah di browser) dan `fallbackUrl` =
`/api/lk21/play?url={url}&server={server}`. Player memakai hls.js dari CDN (dimuat dinamis seperti
SDK Discord; Safari boleh native) dan status sinkron berjalan dari `api/nobar.js` seperti biasa.
Bila server pilihan menjawab error, sesi tetap tercatat tanpa video dan host diberi menu pilih
server lain untuk retry `/stream` pada sesi yang sama. Signature `proxy_hls` berumur pendek dan
hanya hidup di state room — tidak disimpan di file sesi bot.

**Catatan state:** disimpan di memory serverless Vercel. Cold start bisa mengosongkan state
(peserta tinggal pilih video lagi). Cukup untuk nobar personal.

## Setup (sekali, di luar kode)

Client ID app ini: `1581287981375815743` (sama dengan `CLIENT_ID` di `.env` bot).

### 1. Deploy frontend + API ke Vercel

Repo ini punya `vercel.json` + `api/*.js` + folder `activity/`, jadi tinggal deploy dari GitHub
(`grenoblu/bot-discord`):

- vercel.com → **Add New Project** → import repo `grenoblu/bot-discord` → Deploy (root directory default).
- Catat domain produksinya, mis. `bot-discord.vercel.app`.
- Environment variable tidak wajib: activity nobar **tidak** pakai OAuth login
  (authorize/authenticate sengaja tidak dipakai), jadi tidak butuh client secret.
  (`api/token.js` tetap ada kalau nanti mau dipakai, tapi tidak dipanggil frontend.)

### 2. Aktifkan Activities di Developer Portal

discord.com/developers/applications → bot ini → **Activities**:

- Enable **Activities**.
- **URL Mappings → Root Mapping**: Prefix `/` → Target = domain Vercel **kamu sendiri**
  **tanpa `https://`** (mis. `bot-discord.vercel.app`, dari langkah 1).
  ⚠️ Jangan isi domain API lain — URL mapping harus domain Vercel kamu sendiri
  (hosting activity ini), bukan domain API katalog.
  Root `/` di Vercel di-rewrite ke `activity/index.html` (lihat `rewrites` di `vercel.json`),
  dan request `/.proxy/api/...` dari activity diteruskan Discord ke `https://<domain-vercel>/api/...`.

### 3. Sambungkan bot ke backend activity

Di `.env` bot (panel hosting / lokal) tambahkan:

```env
ACTIVITY_API_URL=https://bot-discord.vercel.app
```

Tanpa ini `/nobar` tetap membuka activity, hanya tanpa video yang sudah ter-seed dari command
(peserta pilih video manual di dalam activity).

### 4. Daftarkan command & restart bot

```bash
npm run deploy   # daftarkan /nobar
npm start        # atau restart server di panel
```

## Pakai

```
/nobar                 buka activity kosong (cari/paste URL di dalam activity)
/nobar tifa            buka activity dengan video pertama hasil "tifa" ter-seed (langsung play dari 0)
/nobar https://…mp4    buka activity dengan URL itu ter-seed
```

Siapa pun bisa play/pause/seek dari player — semua peserta activity ikut tersinkron
(playback dirapikan ulang kalau drift > 4 detik dan player siap/tidak buffering). Autoplay yang diblokir browser
ditangani tombol “klik buat mulai nonton”.

## Troubleshooting

- **“activity nobar belum bisa dibuka”** → Activities belum enable di portal, atau URL mapping salah.
- **Status “mode lokal” di activity** → activity dibuka langsung dari domain Vercel (bukan dari
  Discord); sinkron hanya jalan kalau dibuka lewat Discord / App Launcher.
- **Activity stuck di “menyambung…”** → pastikan dibuka dari Discord (bukan tab browser biasa);
  di luar Discord activity berjalan dalam mode lokal tanpa sinkronisasi.
