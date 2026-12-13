// Supervisor proses bot: `npm start` menjalankan file ini, dan file ini yang
// menjalankan src/index.js. Kalau proses bot keluar (crash, atau sengaja
// dimatikan lewat SSH saat deploy), bot otomatis dinyalakan lagi dengan
// backoff. Ini yang bikin deploy cukup via SSH:
//   upload file -> pkill -f 'node src/index.js' -> supervisor respawn.
import { spawn } from 'node:child_process';

const RESTART_DELAY_MS = 3000;
const MAX_DELAY_MS = 60000;
let child = null;
let stopping = false;
let quickExits = 0;
let startedAt = 0;

function start() {
  startedAt = Date.now();
  child = spawn(process.execPath, ['src/index.js'], { stdio: 'inherit', env: process.env });
  child.on('exit', (code, signal) => {
    child = null;
    if (stopping) return;
    quickExits = Date.now() - startedAt < 30000 ? quickExits + 1 : 0;
    const delay = Math.min(MAX_DELAY_MS, RESTART_DELAY_MS * 2 ** quickExits);
    console.log(`[supervisor] bot keluar (code=${code} signal=${signal}) — restart dalam ${delay}ms`);
    setTimeout(start, delay);
  });
}

function shutdown(sig) {
  stopping = true;
  console.log(`[supervisor] menerima ${sig}, berhenti.`);
  try { child?.kill(sig); } catch {}
  process.exit(0);
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

start();
