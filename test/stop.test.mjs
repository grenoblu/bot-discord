import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { __resetStoreForTests, createSession, SessionStatus } from '../src/lk21/sessions.js';
import { stopNobarSession } from '../src/lk21/stop.js';

let dir;
let posts;

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'nobar-stop-'));
  process.env.NOBAR_STATE_FILE = path.join(dir, 'sessions.json');
  process.env.ACTIVITY_API_URL = 'https://activity.test';
  __resetStoreForTests();
  posts = [];
  globalThis.fetch = async (url, options = {}) => {
    if (options.method === 'POST') {
      posts.push({ url: String(url), body: JSON.parse(options.body) });
    }
    return new Response(JSON.stringify({ ok: true, state: null }), { status: 200 });
  };
});

afterEach(() => {
  delete process.env.ACTIVITY_API_URL;
  delete process.env.NOBAR_STATE_FILE;
  __resetStoreForTests();
  rmSync(dir, { recursive: true, force: true });
});

test('stop hanya mengirim state ke room sesi terpilih', async () => {
  const a = createSession({ guildId: 'g1', voiceChannelId: 'v1', textChannelId: 't1', hostId: 'h', title: 'A' }).session;
  const b = createSession({ guildId: 'g1', voiceChannelId: 'v2', textChannelId: 't2', hostId: 'h', title: 'B' }).session;

  const out = await stopNobarSession(a);

  assert.equal(out.activity, 'stopped');
  assert.equal(a.status, SessionStatus.STOPPED);
  assert.equal(b.status, SessionStatus.LOBBY);
  const rooms = posts.map((p) => p.body.room);
  assert.ok(rooms.includes('v1'));
  assert.ok(rooms.includes('t1'));
  assert.ok(!rooms.includes('v2'));
  assert.ok(!rooms.includes('t2'));
  assert.ok(!rooms.includes('guild:g1'), 'fallback guild dipakai bersama saat ada sesi lain');
  assert.ok(posts.every((p) => p.body.stopped === true && p.body.playing === false));
});

test('stop satu-satunya sesi boleh memakai fallback guild', async () => {
  const a = createSession({ guildId: 'g1', voiceChannelId: 'v1', hostId: 'h', title: 'A' }).session;
  await stopNobarSession(a);
  assert.ok(posts.some((p) => p.body.room === 'guild:g1'));
});

test('backend gagal: sesi lokal tetap berhenti dan dilaporkan failed', async () => {
  globalThis.fetch = async () => new Response('nope', { status: 500 });
  const a = createSession({ guildId: 'g1', voiceChannelId: 'v1', hostId: 'h', title: 'A' }).session;

  const out = await stopNobarSession(a);

  assert.equal(out.activity, 'failed');
  assert.equal(a.status, SessionStatus.STOPPED);
});

test('tanpa ACTIVITY_API_URL: stop lokal, activity skipped', async () => {
  delete process.env.ACTIVITY_API_URL;
  const a = createSession({ guildId: 'g1', voiceChannelId: 'v1', hostId: 'h', title: 'A' }).session;

  const out = await stopNobarSession(a);

  assert.equal(out.activity, 'skipped');
  assert.equal(a.status, SessionStatus.STOPPED);
  assert.equal(posts.length, 0);
});
