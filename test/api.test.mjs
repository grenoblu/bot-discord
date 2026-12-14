import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  absoluteProxyHls,
  buildPlayUrl,
  clearApiCache,
  getDetail,
  getLatest,
  getStream,
  Lk21Error,
  normalizeDetail,
  normalizeItem,
  normalizeStreamResult,
  searchLk21,
  searchQueryFromUrl,
  slugifyQuery,
} from '../src/lk21/api.js';

const calls = [];

function mockFetch(handler) {
  calls.length = 0;
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), options });
    return handler(String(url), options);
  };
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

beforeEach(() => clearApiCache());

test('normalizeItem: merapikan field dan menyimpulkan kind', () => {
  const movie = normalizeItem({
    title: '  Film Uji  ',
    url: 'https://lk21.de/film-uji-2026',
    poster: 'bukan-url',
    year: 2026,
    episodes: null,
    season: null,
    duration: '02:00',
    quality: 'HD',
    rating: 8.1,
  });
  assert.equal(movie.title, 'Film Uji');
  assert.equal(movie.slug, 'film-uji-2026');
  assert.equal(movie.poster, null);
  assert.equal(movie.kind, 'movie');
  assert.equal(movie.year, '2026');
  assert.equal(movie.rating, '8.1');

  const series = normalizeItem({ title: 'S', url: 'https://lk21.de/s', episodes: 8, season: 2 });
  assert.equal(series.kind, 'series');
  assert.equal(normalizeItem({ title: '' }), null);
  assert.equal(normalizeItem(null), null);
});

test('normalizeDetail: metadata + servers/episode ber-URL dipertahankan, DOWNLOAD dibuang', () => {
  const detail = normalizeDetail({
    title: 'Judul',
    genre: ['Aksi', 'Drama'],
    country: 'Indonesia',
    director: 'Sutradara',
    servers: [
      { server: 'p2p', url: 'https://videonode.de/iframe3/p2p/abc' },
      { server: 'cast', url: 'https://videonode.de/iframe3/cast/def' },
      { server: 'p2p', url: 'https://videonode.de/iframe3/p2p/duplikat' },
      { server: '', url: 'https://contoh/x' },
      { server: 'rusak', url: 'bukan-url' },
    ],
    episodes: [
      { title: 'Play Awal', url: 'https://tv1.example/ep1' },
      { title: 'Episode 2', url: 'https://lk21.de/ep2' },
      { title: 'DOWNLOAD', url: 'https://dadadidi.de/ep1/' },
      { title: 'Play Awal lagi', url: 'https://tv1.example/ep1' },
      { title: 'Tanpa URL' },
    ],
  });
  assert.equal(detail.title, 'Judul');
  assert.deepEqual(detail.genre, ['Aksi', 'Drama']);
  assert.equal(detail.country, 'Indonesia');
  assert.equal(detail.director, 'Sutradara');
  assert.deepEqual(detail.servers, [
    { server: 'p2p', url: 'https://videonode.de/iframe3/p2p/abc' },
    { server: 'cast', url: 'https://videonode.de/iframe3/cast/def' },
  ]);
  assert.deepEqual(detail.episodes, [
    { title: 'Play Awal', url: 'https://tv1.example/ep1' },
    { title: 'Episode 2', url: 'https://lk21.de/ep2' },
  ]);
});

test('getLatest: URL benar, featured+results di-dedupe per slug', async () => {
  mockFetch(() => json({
    status: true,
    result: {
      type: 'movie',
      page: 1,
      total: 2,
      featured: [{ title: 'A', url: 'https://lk21.de/a', episodes: 4, season: 1 }],
      results: [
        { title: 'A lagi', url: 'https://lk21.de/a', episodes: null },
        { title: 'B', url: 'https://lk21.de/b' },
      ],
    },
  }));
  const out = await getLatest({ type: 'all', page: 1 });
  assert.equal(out.items.length, 2);
  assert.equal(out.items[0].title, 'A');
  assert.ok(calls[0].url.includes('/latest?type=movie&page=1'));
});

test('searchLk21: query di-encode dan parameter dikirim apa adanya', async () => {
  mockFetch(() => json({
    status: true,
    result: {
      type: 'series',
      page: 2,
      total: 40,
      results: [{ title: 'S', url: 'https://lk21.de/s', episodes: 8, season: 2 }],
    },
  }));
  const out = await searchLk21({ q: 'spider man', type: 'series', page: 2, limit: 5 });
  assert.ok(calls[0].url.includes('/search?q=spider%20man&page=2&type=series&limit=5'));
  assert.equal(out.total, 40);
  assert.equal(out.items[0].kind, 'series');
});

test('searchLk21: kata kunci kosong ditolak tanpa request', async () => {
  mockFetch(() => json({ status: true, result: { results: [] } }));
  await assert.rejects(
    () => searchLk21({ q: '   ' }),
    (error) => error instanceof Lk21Error && error.code === 'VALIDATION',
  );
  assert.equal(calls.length, 0);
});

test('searchLk21: query kosong hasil -> coba varian slug sekali', async () => {
  mockFetch((url) => {
    const q = new URL(url).searchParams.get('q');
    if (q === 'spider-man') {
      return json({
        status: true,
        result: { type: 'all', page: 1, total: 1, results: [{ title: 'Spider-Man', url: 'https://lk21.de/spider-man-2002' }] },
      });
    }
    return json({ status: true, result: { type: 'all', page: 1, total: 0, results: [] } });
  });
  const out = await searchLk21({ q: 'Spider Man!', type: 'all', page: 1, limit: 8 });
  assert.equal(out.items.length, 1);
  assert.equal(out.items[0].title, 'Spider-Man');
  assert.equal(calls.length, 2);
  assert.ok(calls[1].url.includes('q=spider-man'));
});

test('searchLk21: 502 sesekali di-retry sekali lalu berhasil', async () => {
  let n = 0;
  mockFetch(() => {
    n += 1;
    if (n === 1) return json({ status: false, message: 'verify HTTP 200' }, 502);
    return json({ status: true, result: { type: 'all', page: 1, total: 1, results: [{ title: 'Loki', url: 'https://lk21.de/loki-2021' }] } });
  });
  const out = await searchLk21({ q: 'loki', type: 'all', page: 1, limit: 8 });
  assert.equal(out.items.length, 1);
  assert.equal(calls.length, 2);
});

test('searchLk21: timeout sesekali di-retry sekali lalu berhasil', async () => {
  let n = 0;
  mockFetch(() => {
    n += 1;
    if (n === 1) {
      const e = new Error('timeout');
      e.name = 'TimeoutError';
      throw e;
    }
    return json({ status: true, result: { type: 'all', page: 1, total: 1, results: [{ title: 'Loki', url: 'https://lk21.de/loki-2021' }] } });
  });
  const out = await searchLk21({ q: 'loki', type: 'all', page: 1, limit: 8 });
  assert.equal(out.items.length, 1);
  assert.equal(calls.length, 2);
});

test('searchLk21: HTTP 400 tidak di-retry', async () => {
  mockFetch(() => json({ status: false, message: 'Parameter wajib' }, 400));
  await assert.rejects(
    () => searchLk21({ q: 'abc', type: 'all', page: 1, limit: 8 }),
    (error) => error.code === 'API' && error.status === 400,
  );
  assert.equal(calls.length, 1);
});

test('searchQueryFromUrl: URL halaman pencarian LK21 -> kata kunci', () => {
  assert.equal(searchQueryFromUrl('https://tv13.lk21official.cc/search?s=koe+no+katachi'), 'koe no katachi');
  assert.equal(searchQueryFromUrl('https://lk21.de/search?q=spider%20man'), 'spider man');
  assert.equal(searchQueryFromUrl('https://lk21.de/search'), '');
  assert.equal(searchQueryFromUrl('https://lk21.de/film/spider-man-2002'), null);
  assert.equal(searchQueryFromUrl('bukan url'), null);
});

test('slugifyQuery: bentuk slug dari query alami', () => {  assert.equal(slugifyQuery('Spider Man!'), 'spider-man');
  assert.equal(slugifyQuery('  The   Loki  '), 'the-loki');
  assert.equal(slugifyQuery('fast & furious'), 'fast-furious');
  assert.equal(slugifyQuery('loki'), 'loki');
});

test('timeout API dipetakan ke kode TIMEOUT', async () => {
  globalThis.fetch = async () => {
    const error = new Error('timeout');
    error.name = 'TimeoutError';
    throw error;
  };
  await assert.rejects(() => getLatest(), (error) => error.code === 'TIMEOUT');
});

test('HTTP error API tidak dikarang datanya', async () => {
  mockFetch(() => json({ status: false, message: 'katalog down' }, 500));
  await assert.rejects(
    () => getLatest(),
    (error) => error.code === 'API' && error.apiMessage === 'katalog down' && error.status === 500,
  );
});

test('getDetail: URL asli dulu; servers lengkap menghentikan pencarian kandidat', async () => {
  mockFetch((url) => {
    assert.ok(!url.includes('dramamu.lk21.de'), 'dramamu tidak perlu dicoba bila URL asli memberi servers');
    return json({
      status: true,
      result: {
        title: 'Detail',
        year: '2026',
        genre: 'Horor',
        country: 'Indonesia',
        director: 'Sutradara',
        servers: [{ server: 'p2p', url: 'https://videonode.de/iframe3/p2p/abc' }],
        episodes: [{ title: 'Episode 1', url: 'https://lk21.de/e1' }],
      },
    });
  });
  const detail = await getDetail('https://lk21.de/film-2026');
  assert.equal(detail.title, 'Detail');
  assert.deepEqual(detail.genre, ['Horor']);
  assert.deepEqual(detail.episodes, [{ title: 'Episode 1', url: 'https://lk21.de/e1' }]);
  assert.equal(detail.servers.length, 1);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].url.includes(encodeURIComponent('https://lk21.de/film-2026')));
});

test('getDetail: 502 di URL asli jatuh ke dramamu (kasus series/episode)', async () => {
  mockFetch((url) => {
    if (!url.includes('dramamu.lk21.de')) {
      return json({ status: false, message: 'Halaman masih berupa redirect, buka URL finalnya dulu.' }, 502);
    }
    return json({
      status: true,
      result: {
        title: 'Series',
        servers: [],
        episodes: [{ title: 'Play Awal', url: 'https://tv1.example/s-ep1' }],
      },
    });
  });
  const detail = await getDetail('https://lk21.de/series-2026');
  assert.equal(detail.title, 'Series');
  assert.deepEqual(detail.episodes, [{ title: 'Play Awal', url: 'https://tv1.example/s-ep1' }]);
  assert.equal(calls.length, 2);
});

test('getDetail: hasil tanpa servers/episodes tidak menang atas kandidat lain', async () => {
  mockFetch((url) => {
    if (!url.includes('dramamu.lk21.de')) {
      // Halaman salah ala d21.team: 200 tapi servers/episodes kosong.
      return json({ status: true, result: { title: 'Berita Film X', servers: [], episodes: [] } });
    }
    return json({
      status: true,
      result: {
        title: 'Series Asli',
        servers: [],
        episodes: [{ title: 'Play Awal', url: 'https://tv1.example/x-ep1' }],
      },
    });
  });
  const detail = await getDetail('https://lk21.de/x-2026');
  assert.equal(detail.title, 'Series Asli');
  assert.equal(calls.length, 2);
});

test('getDetail: URL tidak valid ditolak', async () => {
  await assert.rejects(() => getDetail('ftp://bukan-http'), (error) => error.code === 'VALIDATION');
});

test('getStream: URL+server pilihan dikirim apa adanya, hasil dinormalisasi', async () => {
  mockFetch(() => json({
    status: true,
    result: {
      server: 'p2p',
      embed: 'https://playcdn.de/abc?cb=3',
      title: 'Film Uji (2026)',
      poster: 'https://poster.example/p.jpg',
      hls: 'https://stream.playcdn.de/playlist/hash/1/0.m3u8?x=1',
      proxy_hls: '/api/lk21/hls?u=https%3A%2F%2Fstream.playcdn.de%2Fplaylist%2Fhash%2F1%2F0.m3u8%3Fx%3D1&s=sig123',
    },
  }));
  const out = await getStream({ url: 'https://lk21.de/film-uji-2026', server: 'p2p' });
  assert.equal(out.server, 'p2p');
  assert.equal(out.title, 'Film Uji (2026)');
  assert.equal(out.hls, 'https://stream.playcdn.de/playlist/hash/1/0.m3u8?x=1');
  assert.ok(out.proxyHls.startsWith('/api/lk21/hls?u='));
  assert.ok(calls[0].url.includes('/stream?url=https%3A%2F%2Flk21.de%2Ffilm-uji-2026&server=p2p'));
  // proxy_hls diselesaikan terhadap origin API, lalu origin-nya diganti
  // ke domain kita sendiri (proxy /api/lk21/hls) — lihat activityOrigin().
  assert.equal(
    absoluteProxyHls(out),
    'https://bot-discord-rosy-zeta.vercel.app/api/lk21/hls?u=https%3A%2F%2Fstream.playcdn.de%2Fplaylist%2Fhash%2F1%2F0.m3u8%3Fx%3D1&s=sig123',
  );
});

test('getStream: tanpa server parameter dihilangkan; hasil tidak di-cache', async () => {
  mockFetch(() => json({
    status: true,
    result: { server: 'p2p', hls: 'https://stream.example/x.m3u8', proxy_hls: '/api/lk21/hls?u=x&s=y' },
  }));
  await getStream({ url: 'https://lk21.de/a-2026' });
  await getStream({ url: 'https://lk21.de/a-2026' });
  assert.equal(calls.length, 2, 'setiap panggilan /stream benar-benar memanggil API');
  assert.ok(!calls[0].url.includes('server='));
});

test('getStream: server aktual dari API dipakai apa adanya (fallback API)', async () => {
  mockFetch(() => json({
    status: true,
    result: { server: 'p2p', hls: 'https://stream.example/x.m3u8', proxy_hls: '/api/lk21/hls?u=x&s=y' },
  }));
  const out = await getStream({ url: 'https://lk21.de/a-2026', server: 'embed' });
  assert.equal(out.server, 'p2p');
});

test('getStream: 502 API dipetakan ke STREAM_UNAVAILABLE dengan pesan API', async () => {
  mockFetch(() => json({ status: false, message: 'verify HTTP 200' }, 502));
  await assert.rejects(
    () => getStream({ url: 'https://lk21.de/a-2026', server: 'cast' }),
    (error) => error instanceof Lk21Error
      && error.code === 'STREAM_UNAVAILABLE'
      && error.status === 502
      && error.apiMessage === 'verify HTTP 200',
  );
});

test('getStream: target tidak valid ditolak tanpa request; buildPlayUrl meng-encode', async () => {
  mockFetch(() => json({ status: true, result: { hls: 'https://stream.example/x.m3u8' } }));
  await assert.rejects(
    () => getStream({ url: 'bukan-url', server: 'p2p' }),
    (error) => error.code === 'VALIDATION',
  );
  await assert.rejects(
    () => getStream({ url: 'https://lk21.de/a', server: 'p2p&injeksi=1' }),
    (error) => error.code === 'VALIDATION',
  );
  assert.equal(calls.length, 0);
  // URL dinormalisasi dulu (spasi -> %20 oleh konstruktor URL),
  // lalu di-encode sebagai nilai parameter.
  assert.equal(
    buildPlayUrl({ url: 'https://lk21.de/film a-2026', server: 'p2p' }),
    'https://bot-discord-rosy-zeta.vercel.app/api/lk21/play?url=https%3A%2F%2Flk21.de%2Ffilm%2520a-2026&server=p2p',
  );
  assert.equal(
    buildPlayUrl({ url: 'https://lk21.de/film-2026' }),
    'https://bot-discord-rosy-zeta.vercel.app/api/lk21/play?url=https%3A%2F%2Flk21.de%2Ffilm-2026',
  );
});

test('normalizeStreamResult/absoluteProxyHls: bentuk tepi', () => {
  assert.equal(normalizeStreamResult(null), null);
  assert.equal(normalizeStreamResult({}), null);
  assert.equal(normalizeStreamResult({ hls: 'ftp://x' }), null);
  const directOnly = normalizeStreamResult({ hls: 'https://stream.example/x.m3u8' });
  assert.equal(absoluteProxyHls(directOnly), 'https://stream.example/x.m3u8');
  const absoluteProxy = normalizeStreamResult({
    hls: 'https://stream.example/x.m3u8',
    proxy_hls: 'https://restapi-base.vercel.app/api/lk21/hls?u=x&s=y',
  });
  assert.equal(absoluteProxyHls(absoluteProxy), 'https://bot-discord-rosy-zeta.vercel.app/api/lk21/hls?u=x&s=y');
  assert.equal(absoluteProxyHls(null), null);
});

test('cache: request identik tidak diulang, error tidak di-cache', async () => {
  mockFetch(() => json({
    status: true,
    result: { type: 'all', page: 1, total: 1, results: [{ title: 'C', url: 'https://lk21.de/c' }] },
  }));
  await searchLk21({ q: 'cache', type: 'all', page: 1, limit: 8 });
  await searchLk21({ q: 'CACHE', type: 'all', page: 1, limit: 8 });
  assert.equal(calls.length, 1);

  clearApiCache();
  mockFetch(() => json({ status: false, message: 'gagal' }, 500));
  await assert.rejects(() => getLatest());
  await assert.rejects(() => getLatest());
  assert.equal(calls.length, 2);
});
