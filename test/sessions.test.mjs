import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  __resetStoreForTests,
  controlRoomsFor,
  countParticipants,
  createSession,
  findSession,
  findSessionByRef,
  formatDuration,
  getSessionById,
  initSessionStore,
  listSessions,
  markLive,
  SessionStatus,
  stopSession,
} from '../src/lk21/sessions.js';

let dir;

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'nobar-test-'));
  process.env.NOBAR_STATE_FILE = path.join(dir, 'sessions.json');
  __resetStoreForTests();
});

afterEach(() => {
  delete process.env.NOBAR_STATE_FILE;
  __resetStoreForTests();
  rmSync(dir, { recursive: true, force: true });
});

test('beberapa sesi di voice channel berbeda hidup berdampingan', () => {
  const a = createSession({ guildId: 'g1', voiceChannelId: 'v1', textChannelId: 't1', hostId: 'h1', title: 'Film A' }).session;
  const b = createSession({ guildId: 'g1', voiceChannelId: 'v2', textChannelId: 't2', hostId: 'h2', title: 'Series B', kind: 'series' }).session;

  assert.equal(a.id.length, 12);
  assert.notEqual(a.id, b.id);
  assert.deepEqual(listSessions('g1').map((s) => s.id), [a.id, b.id]);
  assert.equal(findSession({ guildId: 'g1', voiceChannelId: 'v2' }).id, b.id);
  assert.equal(findSession({ guildId: 'g1', voiceChannelId: 'tidak-ada' }), null);
});

test('voice channel yang sama tidak bisa punya dua sesi', () => {
  const first = createSession({ guildId: 'g1', voiceChannelId: 'v1', hostId: 'h1', title: 'Pertama' });
  const second = createSession({ guildId: 'g1', voiceChannelId: 'v1', hostId: 'h2', title: 'Kedua' });
  assert.equal(second.conflict, true);
  assert.equal(second.session.id, first.session.id);
  assert.equal(listSessions('g1').length, 1);
});

test('stop satu sesi tidak menyentuh sesi lain', () => {
  const a = createSession({ guildId: 'g1', voiceChannelId: 'v1', hostId: 'h', title: 'A' }).session;
  const b = createSession({ guildId: 'g1', voiceChannelId: 'v2', hostId: 'h', title: 'B' }).session;

  stopSession(a);

  assert.equal(getSessionById(a.id).status, SessionStatus.STOPPED);
  assert.deepEqual(listSessions('g1').map((s) => s.id), [b.id]);
});

test('sesi dipulihkan dari disk setelah restart', () => {
  const a = createSession({ guildId: 'g1', voiceChannelId: 'v1', hostId: 'h', title: 'Restart Test' }).session;
  markLive(a, { instanceId: 'inst-1', rooms: ['room-1'] });

  __resetStoreForTests(); // simulasi proses bot baru
  assert.equal(initSessionStore(), 1);

  const restored = findSession({ guildId: 'g1', voiceChannelId: 'v1' });
  assert.equal(restored.id, a.id);
  assert.equal(restored.status, SessionStatus.LIVE);
  assert.equal(restored.restored, true);
  assert.equal(restored.activityInstanceId, 'inst-1');
  assert.ok(restored.rooms.includes('room-1'));
});

test('server/sourceUrl/episodeUrl sesi ikut tersimpan & dipulihkan, tanpa URL HLS', async () => {
  const { readFileSync } = await import('node:fs');
  const a = createSession({
    guildId: 'g1', voiceChannelId: 'v1', hostId: 'h', title: 'Film Stream',
    server: 'p2p', sourceUrl: 'https://lk21.de/film-2026', episodeUrl: null,
  }).session;
  assert.equal(a.server, 'p2p');
  assert.equal(a.sourceUrl, 'https://lk21.de/film-2026');

  __resetStoreForTests();
  assert.equal(initSessionStore(), 1);
  const restored = getSessionById(a.id);
  assert.equal(restored.server, 'p2p');
  assert.equal(restored.sourceUrl, 'https://lk21.de/film-2026');

  const onDisk = readFileSync(process.env.NOBAR_STATE_FILE, 'utf8');
  assert.ok(!onDisk.includes('proxy_hls') && !onDisk.includes('.m3u8') && !onDisk.includes('sig123'));
});

test('findSessionByRef: id, awalan id, atau potongan judul', () => {
  const a = createSession({ guildId: 'g1', voiceChannelId: 'v1', hostId: 'h', title: 'Midnight Movie' }).session;
  createSession({ guildId: 'g1', voiceChannelId: 'v2', hostId: 'h', title: 'Film Lain' });

  assert.equal(findSessionByRef('g1', a.id).id, a.id);
  assert.equal(findSessionByRef('g1', a.id.slice(0, 6)).id, a.id);
  assert.equal(findSessionByRef('g1', 'midnight').id, a.id);
  assert.equal(findSessionByRef('g1', 'tidak cocok'), null);
  assert.equal(findSessionByRef('g-lain', a.id), null);
});

test('controlRoomsFor: fallback guild hanya saat sendirian di guild', () => {
  const a = createSession({ guildId: 'g1', voiceChannelId: 'v1', hostId: 'h', title: 'A' }).session;
  const b = createSession({ guildId: 'g1', voiceChannelId: 'v2', hostId: 'h', title: 'B' }).session;

  assert.deepEqual(controlRoomsFor(a), ['v1']);
  assert.deepEqual(controlRoomsFor(b), ['v2']);

  stopSession(b);
  assert.deepEqual(controlRoomsFor(a), ['v1', 'guild:g1']);
});

test('countParticipants hanya menghitung manusia dan tidak menebak', () => {
  const guild = {
    channels: {
      cache: new Map([
        ['v1', {
          members: new Map([
            ['m1', { user: { bot: false } }],
            ['m2', { user: { bot: true } }],
            ['m3', { user: { bot: false } }],
          ]),
        }],
      ]),
    },
  };
  assert.equal(countParticipants(guild, 'v1'), 2);
  assert.equal(countParticipants(guild, 'tidak-ada'), null);
  assert.equal(countParticipants(null, 'v1'), null);
});

test('formatDuration', () => {
  assert.equal(formatDuration(0), '0m 00d');
  assert.equal(formatDuration(65_000), '1m 05d');
  assert.equal(formatDuration(3_661_000), '1j 01m 01d');
});
