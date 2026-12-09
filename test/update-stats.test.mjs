import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createClient, fetchDownloads, lastCompleteMonth, needsUpdate, trackedPackages, validDownloads
} from '../scripts/update-stats.mjs';

const november = { start: '2026-11-01', end: '2026-11-30', month: 'November 2026' };
const point = (name, downloads, period = november) =>
  ({ package: name, downloads, start: period.start, end: period.end });

function fakeFetch(responses) {
  const calls = [];
  const fetch = async url => {
    calls.push(url);
    const next = responses.shift();
    if (next instanceof Error) throw next;
    const { status = 200, body = null, headers = {} } = next;
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: { get: name => headers[name] ?? null },
      json: async () => body
    };
  };
  return { fetch, calls };
}

const noSleep = { sleep: async () => {} };

test('lastCompleteMonth returns the previous UTC calendar month', () => {
  assert.deepEqual(lastCompleteMonth(new Date('2026-12-08T10:00:00Z')), november);
  assert.deepEqual(lastCompleteMonth(new Date('2027-01-01T00:00:00Z')),
    { start: '2026-12-01', end: '2026-12-31', month: 'December 2026' });
  assert.deepEqual(lastCompleteMonth(new Date('2028-03-15T00:00:00Z')),
    { start: '2028-02-01', end: '2028-02-29', month: 'February 2028' });
});

test('trackedPackages includes total and featured packages once, sorted', () => {
  const projects = [
    { npmPackage: 'strtok3', includeInDownloadTotal: true },
    { npmPackage: 'file-type', feature: {} },
    { npmPackage: 'strtok3', includeInDownloadTotal: true },
    { npmPackage: 'not-tracked' },
    { name: 'no package', includeInDownloadTotal: true }
  ];
  assert.deepEqual(trackedPackages(projects), ['file-type', 'strtok3']);
});

test('needsUpdate only when the month changes or a package is missing', () => {
  const stats = { ...november, downloads: { a: 1, b: 0 } };
  assert.equal(needsUpdate(stats, november, ['a', 'b']), false);
  assert.equal(needsUpdate(null, november, ['a']), true);
  assert.equal(needsUpdate(stats, { start: '2026-12-01', end: '2026-12-31' }, ['a']), true);
  assert.equal(needsUpdate(stats, november, ['a', 'c']), true);
  assert.equal(needsUpdate({ ...november, downloads: { a: '1' } }, november, ['a']), true);
});

test('validDownloads rejects mismatched or malformed data', () => {
  assert.equal(validDownloads(point('a', 5), 'a', november), true);
  assert.equal(validDownloads(point('a', 0), 'a', november), true);
  assert.equal(validDownloads(point('b', 5), 'a', november), false);
  assert.equal(validDownloads(point('a', -1), 'a', november), false);
  assert.equal(validDownloads(point('a', 1.5), 'a', november), false);
  assert.equal(validDownloads({ ...point('a', 5), end: '2026-11-29' }, 'a', november), false);
  assert.equal(validDownloads(null, 'a', november), false);
});

test('fetchDownloads bulk-fetches unscoped packages and fetches scoped ones singly', async () => {
  const { fetch, calls } = fakeFetch([
    { body: { strtok3: point('strtok3', 200), 'music-metadata': point('music-metadata', 100) } },
    { body: point('@tokenizer/token', 0) }
  ]);
  const downloads = await fetchDownloads(['@tokenizer/token', 'music-metadata', 'strtok3'],
    november, createClient({ fetch, ...noSleep }));
  assert.deepEqual(downloads, { '@tokenizer/token': 0, 'music-metadata': 100, strtok3: 200 });
  assert.deepEqual(calls, [
    'https://api.npmjs.org/downloads/point/2026-11-01:2026-11-30/music-metadata,strtok3',
    'https://api.npmjs.org/downloads/point/2026-11-01:2026-11-30/%40tokenizer%2Ftoken'
  ]);
});

test('fetchDownloads handles a single unscoped package response', async () => {
  const { fetch } = fakeFetch([{ body: point('strtok3', 7) }]);
  assert.deepEqual(await fetchDownloads(['strtok3'], november, createClient({ fetch, ...noSleep })),
    { strtok3: 7 });
});

test('fetchDownloads fails when any package is missing or invalid', async () => {
  const missing = fakeFetch([{ body: { strtok3: point('strtok3', 1), 'music-metadata': null } }]);
  await assert.rejects(fetchDownloads(['music-metadata', 'strtok3'], november,
    createClient({ fetch: missing.fetch, ...noSleep })), /music-metadata/);

  const wrongMonth = fakeFetch([{ body: point('@a/b', 1, { start: '2026-10-01', end: '2026-10-31' }) }]);
  await assert.rejects(fetchDownloads(['@a/b'], november,
    createClient({ fetch: wrongMonth.fetch, ...noSleep })), /Invalid npm statistics for @a\/b/);
});

test('client retries network errors, timeouts, 429 and 5xx, honouring Retry-After', async () => {
  const waits = [];
  const { fetch, calls } = fakeFetch([
    new Error('socket hang up'),
    { status: 429, headers: { 'Retry-After': '7' } },
    { status: 503 },
    { body: { ok: true } }
  ]);
  const client = createClient({ fetch, sleep: async ms => { waits.push(ms); } });
  assert.deepEqual(await client.getJson('https://example.test/x'), { ok: true });
  assert.equal(calls.length, 4);
  const backoffs = waits.filter(ms => ms >= 1000);
  assert.deepEqual(backoffs, [2000, 7000, 8000]);
});

test('client gives up after four attempts', async () => {
  const { fetch, calls } = fakeFetch(Array.from({ length: 5 }, () => ({ status: 500 })));
  await assert.rejects(createClient({ fetch, ...noSleep }).getJson('https://example.test/x'),
    /HTTP 500 after 4 attempts/);
  assert.equal(calls.length, 4);
});

test('client does not retry client errors or very long Retry-After', async () => {
  const notFound = fakeFetch([{ status: 404 }]);
  await assert.rejects(createClient({ fetch: notFound.fetch, ...noSleep }).getJson('https://example.test/x'),
    /HTTP 404/);
  assert.equal(notFound.calls.length, 1);

  const longWait = fakeFetch([{ status: 429, headers: { 'Retry-After': '600' } }]);
  await assert.rejects(createClient({ fetch: longWait.fetch, ...noSleep }).getJson('https://example.test/x'),
    /asked to wait 600 s/);
  assert.equal(longWait.calls.length, 1);
});
