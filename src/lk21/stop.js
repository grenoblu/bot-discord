// Penghentian satu sesi nobar: kirim state `stopped` ke room Activity
// milik sesi itu saja, lalu tandai sesi berhenti di registry bot.
// Sesi lain di voice channel lain tidak tersentuh.
import {
  activityApiBase,
  controlRoomsFor,
  postActivityState,
  sessionTitleText,
  stopSession,
} from './sessions.js';

/**
 * @returns {Promise<{activity: 'stopped'|'failed'|'skipped'}>}
 * - stopped: state stopped berhasil dikirim ke semua room
 * - failed: backend Activity gagal menjawab (sesi lokal tetap dihentikan)
 * - skipped: ACTIVITY_API_URL tidak diset / tidak ada room
 */
export async function stopNobarSession(session, { apiBase = activityApiBase() } = {}) {
  if (!session) return { activity: 'skipped' };
  const rooms = controlRoomsFor(session);
  let activity = 'skipped';
  if (apiBase && rooms.length) {
    const ok = await postActivityState(apiBase, rooms, {
      videoUrl: '',
      fallbackUrl: '',
      playing: false,
      position: 0,
      stopped: true,
      hostId: session.hostId,
      title: sessionTitleText(session),
    }).catch(() => false);
    activity = ok ? 'stopped' : 'failed';
  }
  stopSession(session);
  return { activity };
}
