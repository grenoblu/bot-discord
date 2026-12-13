// Pastikan binary yt-dlp tersedia untuk platform saat ini sebelum bot start.
// Windows: pakai bin/yt-dlp.exe yang diunduh manual (skip kalau sudah ada).
// Linux/macOS (mis. panel hosting): download dari GitHub releases kalau belum ada.
// Kegagalan di sini tidak menggagalkan startup — jalur musik utama pakai
// direct stream URL + ffmpeg, yt-dlp hanya fallback.
import { chmod, mkdir, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BOT_DIR = path.dirname(fileURLToPath(import.meta.url)) + path.sep + '..';
const isWin = process.platform === 'win32';
const binName = isWin ? 'yt-dlp.exe' : 'yt-dlp';
const binPath = path.join(BOT_DIR, 'bin', binName);
const asset = isWin ? null : process.platform === 'darwin' ? 'yt-dlp_macos' : 'yt-dlp_linux';

async function exists(p) {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

async function main() {
  if (await exists(binPath)) return;
  if (!asset) {
    console.warn(`[ensure-ytdlp] ${binName} belum ada di bin/ — download manual dari https://github.com/yt-dlp/yt-dlp/releases (fitur fallback yt-dlp nonaktif).`);
    return;
  }

  const url = `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${asset}`;
  console.log(`[ensure-ytdlp] mengunduh ${asset} dari GitHub releases...`);
  await mkdir(path.dirname(binPath), { recursive: true });
  const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = Buffer.from(await res.arrayBuffer());
  const tmp = `${binPath}.tmp`;
  await writeFile(tmp, data);
  await chmod(tmp, 0o755);
  await rename(tmp, binPath);
  console.log(`[ensure-ytdlp] selesai (${(data.length / 1024 / 1024).toFixed(1)} MB) -> ${binPath}`);
}

main().catch((error) => {
  console.warn(`[ensure-ytdlp] gagal menyiapkan yt-dlp (${error.message}) — bot tetap jalan, fallback yt-dlp mungkin tidak tersedia.`);
});
