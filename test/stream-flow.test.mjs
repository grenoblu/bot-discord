import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { clearApiCache } from '../src/lk21/api.js';
import { handleNobarInteraction, startCatalog } from '../src/lk21/buttons.js';
import {
  __resetStoreForTests,
  getSessionById,
  listSessions,
  SessionStatus,
} from '../src/lk21/sessions.js';

// CATATAN: test alur lengkap bot (latest/search -> detail -> episode/
// server -> /stream -> seed Activity) dengan fetch API dimock.
// fetch yang TIDAK dimock ke API live tidak ada di file ini.

let dir;
let streamCalls;
let activityPosts;
let searchQueries;

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function mockFetch() {
  streamCalls = [];
  activityPosts = [];
  searchQueries = [];
  globalThis.fetch = async (rawUrl, options = {}) => {
    const url = String(rawUrl);
    const parsed = new URL(url);

    if (url.startsWith('https://activity.test/api/nobar')) {
      if (options.method === 'POST') {
        activityPosts.push(JSON.parse(options.body));
        return json({ ok: true });
      }
      return json({ state: null });
    }

    if (parsed.pathname.endsWith('/latest')) {
      const type = parsed.searchParams.get('type') ?? 'movie';
      if (type === 'series') {
        return json({
          status: true,
          result: {
            type: 'series', page: 1, total: 1, featured: [],
            results: [{
              title: 'Series Uji', url: 'https://lk21.de/series-uji-2026',
              poster: null, rating: '8.0', year: '2026', episodes: 2, season: 1,
              duration: null, quality: null,
            }],
          },
        });
      }
      return json({
        status: true,
        result: {
          type: 'movie', page: 1, total: 1, featured: [],
          results: [{
            title: 'Film Uji', url: 'https://lk21.de/film-uji-2026',
            poster: null, rating: '7.5', year: '2026', episodes: null, season: null,
            duration: '01:40', quality: 'HD',
          }],
        },
      });
    }

    if (parsed.pathname.endsWith('/search')) {
      const q = parsed.searchParams.get('q') ?? '';
      searchQueries.push(q);
      const found = /koe no katachi/i.test(q) || /koe-no-katachi/i.test(q);
      return json({
        status: true,
        result: {
          type: 'all', page: 1, total: found ? 1 : 0,
          results: found
            ? [{ title: 'Koe no Katachi', url: 'https://lk21.de/koe-no-katachi-2016', poster: null, rating: '8.2', year: '2016' }]
            : [],
        },
      });
    }

    if (parsed.pathname.endsWith('/detail')) {
      const target = parsed.searchParams.get('url') ?? '';
      if (target.includes('series-uji-season-1-episode')) {
        return json({
          status: true,
          result: {
            title: 'Series Uji - Season 1 Episode 1 (2026)',
            servers: [
              { server: 'p2p', url: 'https://videonode.de/iframe3/p2p/ep1' },
              { server: 'cast', url: 'https://videonode.de/iframe3/cast/ep1' },
            ],
            episodes: [],
          },
        });
      }
      if (target.includes('series-uji-2026')) {
        return json({
          status: true,
          result: {
            title: 'Series Uji (2026)',
            servers: [],
            episodes: [
              { title: 'Play Awal', url: 'https://tv1.example/series-uji-season-1-episode-1-2026' },
              { title: 'Play Terbaru', url: 'https://tv1.example/series-uji-season-1-episode-2-2026' },
              { title: 'DOWNLOAD', url: 'https://dadadidi.de/series-uji-season-1-episode-1-2026' },
            ],
          },
        });
      }
      return json({
        status: true,
        result: {
          title: 'Film Uji (2026)',
          servers: [
            { server: 'p2p', url: 'https://videonode.de/iframe3/p2p/abc' },
            { server: 'cast', url: 'https://videonode.de/iframe3/cast/def' },
          ],
          episodes: [],
        },
      });
    }

    if (parsed.pathname.endsWith('/stream')) {
      const target = parsed.searchParams.get('url');
      const server = parsed.searchParams.get('server');
      streamCalls.push({ url: target, server });
      if (server === 'p2p') {
        const sig = target.includes('episode') ? 'sigeps' : 'sigp2p';
        return json({
          status: true,
          result: {
            server: 'p2p',
            embed: 'https://playcdn.de/embed123',
            title: 'Hasil Stream',
            poster: null,
            hls: 'https://stream.example/playlist/x/0.m3u8?x=1',
            proxy_hls: `/api/lk21/hls?u=${encodeURIComponent('https://stream.example/playlist/x/0.m3u8?x=1')}&s=${sig}`,
          },
        });
      }
      return json({ status: false, message: 'verify HTTP 200' }, 502);
    }

    return json({ status: false, message: 'tidak dikenal' }, 404);
  };
}

function makeInteraction({ userId = 'owner-1', voiceChannelId = 'v1', textChannelId = 't1', customId = null, values = null } = {}) {
  const calls = { updates: [], editReplies: [], replies: [], followUps: [], launches: 0 };
  const interaction = {
    user: { id: userId },
    guildId: 'g1',
    guild: { channels: { cache: new Map() } },
    channelId: textChannelId,
    channel: { type: 0, id: textChannelId },
    member: { voice: { channelId: voiceChannelId } },
    memberPermissions: { has: () => false },
    customId,
    values,
    async deferReply() {},
    async deferUpdate() {},
    async update(payload) { calls.updates.push(payload); return payload; },
    async editReply(payload) { calls.editReplies.push(payload); return payload; },
    async reply(payload) { calls.replies.push(payload); return payload; },
    async followUp(payload) { calls.followUps.push(payload); return payload; },
    async launchActivity() {
      calls.launches += 1;
      return { resource: { activityInstance: { id: `inst-${voiceChannelId}` } } };
    },
  };
  return { interaction, calls };
}

function customIds(payload) {
  if (!payload?.components) return [];
  const json = JSON.stringify(payload.components.map((row) => row.toJSON()));
  return [...json.matchAll(/nobarlk:([a-z]+):([0-9a-f]{16})/g)].map((m) => `nobarlk:${m[1]}:${m[2]}`);
}

function tokenOf(payload, action) {
  const found = customIds(payload).find((id) => id.startsWith(`nobarlk:${action}:`));
  assert.ok(found, `komponen ${action} tidak ditemukan di payload`);
  return found.split(':')[2];
}

function lastPayload(calls) {
  return calls.editReplies.at(-1) ?? calls.updates.at(-1);
}

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'nobar-stream-'));
  process.env.NOBAR_STATE_FILE = path.join(dir, 'sessions.json');
  process.env.ACTIVITY_API_URL = 'https://activity.test';
  __resetStoreForTests();
  clearApiCache();
  mockFetch();
});

afterEach(() => {
  delete process.env.ACTIVITY_API_URL;
  delete process.env.NOBAR_STATE_FILE;
  __resetStoreForTests();
  clearApiCache();
  rmSync(dir, { recursive: true, force: true });
});

test('alur movie: /stream hanya setelah pilih server + Mulai Nobar, sekali saja', async () => {
  const catalog = makeInteraction();
  await startCatalog(catalog.interaction, { mode: 'latest', type: 'movie' });
  assert.equal(streamCalls.length, 0);
  const token = tokenOf(lastPayload(catalog.calls), 'pick');

  const pick = makeInteraction({ customId: `nobarlk:pick:${token}`, values: ['0'] });
  await handleNobarInteraction(pick.interaction);
  assert.equal(streamCalls.length, 0, 'detail tidak boleh memanggil /stream');
  assert.ok(customIds(lastPayload(pick.calls)).some((id) => id.startsWith('nobarlk:srv:')));

  // Mulai tanpa server: ditolak, tanpa request, tanpa sesi.
  const noServer = makeInteraction({ customId: `nobarlk:start:${token}` });
  await handleNobarInteraction(noServer.interaction);
  assert.equal(streamCalls.length, 0);
  assert.equal(listSessions('g1').length, 0);
  assert.match(noServer.calls.replies[0]?.content ?? '', /Pilih server/);

  // Orang lain tidak bisa mengoperasikan panel ini.
  const stranger = makeInteraction({ userId: 'orang-lain', customId: `nobarlk:srv:${token}`, values: ['p2p'] });
  await handleNobarInteraction(stranger.interaction);
  assert.match(stranger.calls.replies[0]?.content ?? '', /milik yang menjalankannya/);

  const srv = makeInteraction({ customId: `nobarlk:srv:${token}`, values: ['p2p'] });
  await handleNobarInteraction(srv.interaction);
  assert.equal(streamCalls.length, 0, 'pilih server saja belum boleh stream');

  const start = makeInteraction({ customId: `nobarlk:start:${token}` });
  await handleNobarInteraction(start.interaction);
  assert.equal(start.calls.launches, 1);
  assert.equal(streamCalls.length, 1);
  assert.deepEqual(streamCalls[0], { url: 'https://lk21.de/film-uji-2026', server: 'p2p' });

  // Seed ke room sesi ini saja: proxy_hls absolut + fallback /play.
  const seed = activityPosts.find((p) => p.videoUrl);
  assert.ok(seed, 'state Activity ter-seed');
  assert.ok(seed.videoUrl.startsWith('https://activity.test/api/lk21/hls?u='));
  assert.ok(seed.videoUrl.includes('&s=sigp2p'));
  assert.ok(seed.fallbackUrl.startsWith('https://activity.test/api/lk21/play?url='));
  assert.ok(seed.fallbackUrl.includes('&server=p2p'));
  assert.deepEqual(new Set(activityPosts.map((p) => p.room)), new Set(['v1', 't1', 'inst-v1', 'guild:g1']));

  const sessions = listSessions('g1');
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].server, 'p2p');
  assert.equal(sessions[0].status, SessionStatus.LIVE);

  // Klik Mulai kedua: guard sesi — tidak ada panggilan /stream baru.
  const again = makeInteraction({ customId: `nobarlk:start:${token}` });
  await handleNobarInteraction(again.interaction);
  assert.equal(streamCalls.length, 1);
  assert.equal(listSessions('g1').length, 1);
});

test('alur series: episode -> server -> stream; cast 502 lalu retry p2p pada sesi sama', async () => {
  const catalog = makeInteraction({ voiceChannelId: 'v9', textChannelId: 't9' });
  await startCatalog(catalog.interaction, { mode: 'latest', type: 'series' });
  const token = tokenOf(lastPayload(catalog.calls), 'pick');

  const pick = makeInteraction({ voiceChannelId: 'v9', textChannelId: 't9', customId: `nobarlk:pick:${token}`, values: ['0'] });
  await handleNobarInteraction(pick.interaction);
  assert.equal(streamCalls.length, 0);
  const afterPick = lastPayload(pick.calls);
  assert.ok(customIds(afterPick).some((id) => id.startsWith('nobarlk:ep:')));
  assert.ok(!customIds(afterPick).some((id) => id.startsWith('nobarlk:srv:')), 'server belum muncul sebelum episode dipilih');

  const ep = makeInteraction({ voiceChannelId: 'v9', textChannelId: 't9', customId: `nobarlk:ep:${token}`, values: ['0'] });
  await handleNobarInteraction(ep.interaction);
  assert.equal(streamCalls.length, 0, 'detail episode tidak boleh memanggil /stream');
  assert.ok(customIds(lastPayload(ep.calls)).some((id) => id.startsWith('nobarlk:srv:')));

  const srvCast = makeInteraction({ voiceChannelId: 'v9', textChannelId: 't9', customId: `nobarlk:srv:${token}`, values: ['cast'] });
  await handleNobarInteraction(srvCast.interaction);
  assert.equal(streamCalls.length, 0);

  const start = makeInteraction({ voiceChannelId: 'v9', textChannelId: 't9', customId: `nobarlk:start:${token}` });
  await handleNobarInteraction(start.interaction);
  assert.equal(streamCalls.length, 1);
  assert.deepEqual(streamCalls[0], { url: 'https://tv1.example/series-uji-season-1-episode-1-2026', server: 'cast' });

  // cast gagal (502 mock): sesi tetap tercatat, room di-seed judul-saja,
  // retry ephemeral tersedia dengan pilihan server.
  const sessions = listSessions('g1');
  assert.equal(sessions.length, 1);
  assert.match(sessions[0].episodeTitle ?? '', /Play Awal/);
  const titleOnlySeeds = activityPosts.filter((p) => p.videoUrl === '');
  assert.ok(titleOnlySeeds.length >= 1);
  const retryFollowUp = start.calls.followUps.find((p) => p.flags);
  assert.ok(retryFollowUp, 'followUp retry ephemeral ada');
  assert.ok(customIds(retryFollowUp).some((id) => id.startsWith('nobarlk:srv:')));
  assert.equal(getSessionById(sessions[0].id).status, SessionStatus.LIVE);

  const retry = makeInteraction({ voiceChannelId: 'v9', textChannelId: 't9', customId: `nobarlk:srv:${token}`, values: ['p2p'] });
  await handleNobarInteraction(retry.interaction);
  assert.equal(streamCalls.length, 2);
  assert.deepEqual(streamCalls[1], { url: 'https://tv1.example/series-uji-season-1-episode-1-2026', server: 'p2p' });
  const seed = activityPosts.find((p) => p.videoUrl);
  assert.ok(seed?.videoUrl.includes('&s=sigeps'));
  assert.equal(listSessions('g1').length, 1, 'retry tidak membuat sesi baru');
  assert.equal(getSessionById(sessions[0].id).server, 'p2p');
});

test('nobarsearch URL /search?s=... memakai kata kuncinya, bukan dibuka sebagai detail', async () => {
  const catalog = makeInteraction();
  await startCatalog(catalog.interaction, {
    mode: 'search',
    type: 'all',
    query: 'https://tv13.lk21official.cc/search?s=koe+no+katachi',
  });
  assert.ok(searchQueries.length >= 1, 'API /search dipanggil');
  assert.ok(searchQueries.some((q) => /koe no katachi/i.test(q)), `query bersih terkirim: ${searchQueries.join(', ')}`);
  const payload = lastPayload(catalog.calls);
  const jsoned = JSON.stringify(payload.embeds?.map((e) => e.toJSON ? e.toJSON() : e) ?? []);
  assert.ok(jsoned.includes('Koe no Katachi'), 'hasil pencarian tampil di katalog');
  assert.ok(customIds(payload).some((id) => id.startsWith('nobarlk:pick:')), 'tombol pilih judul tersedia');

  // URL pencarian tanpa kata kunci: pesan jelas, tanpa request.
  const before = searchQueries.length;
  const empty = makeInteraction();
  await startCatalog(empty.interaction, { mode: 'search', type: 'all', query: 'https://tv13.lk21official.cc/search' });
  assert.equal(searchQueries.length, before, 'tidak ada request untuk URL pencarian kosong');
  assert.match(JSON.stringify(lastPayload(empty.calls)), /tidak berisi kata kunci/i);
});
