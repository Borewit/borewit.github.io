// Fetches npm downloads for the last complete UTC calendar month and writes
// _data/stats.json, which Jekyll renders into the page at build time.
//
// The file is rewritten only when the month changes or packages are missing,
// so a daily run commits about once a month. Any failure leaves the existing
// file untouched: the page keeps showing the previous complete month.

import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const projectsFile = new URL('_data/projects.json', root);
const statsFile = new URL('_data/stats.json', root);

const requestInterval = 300;
const requestTimeout = 15000;
const maxAttempts = 4;
const maxRetryAfter = 120000;

export function lastCompleteMonth(now = new Date()) {
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0));
  const day = date => date.toISOString().slice(0, 10);
  const month = new Intl.DateTimeFormat('en-US', {
    month: 'long', year: 'numeric', timeZone: 'UTC'
  }).format(start);
  return { start: day(start), end: day(end), month };
}

export function trackedPackages(projects) {
  return [...new Set(projects
    .filter(project => project.npmPackage && (project.includeInDownloadTotal || project.feature))
    .map(project => project.npmPackage))].sort();
}

export function needsUpdate(stats, period, packages) {
  if (!stats || stats.start !== period.start || stats.end !== period.end) return true;
  return packages.some(name => !Number.isSafeInteger(stats.downloads?.[name]));
}

export function validDownloads(data, name, period) {
  return Boolean(data) && data.package === name && data.start === period.start &&
    data.end === period.end && Number.isSafeInteger(data.downloads) && data.downloads >= 0;
}

function retryAfter(response) {
  const value = response.headers.get('Retry-After');
  if (!value) return 0;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const delay = Date.parse(value) - Date.now();
  return Number.isFinite(delay) ? Math.max(0, delay) : 0;
}

export function createClient({ fetch = globalThis.fetch, sleep = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
  let nextRequestAt = 0;

  async function getJson(url) {
    for (let attempt = 1; ; attempt++) {
      const wait = nextRequestAt - Date.now();
      if (wait > 0) await sleep(wait);
      nextRequestAt = Date.now() + requestInterval;

      let response;
      let reason;
      let delay = 0;
      try {
        response = await fetch(url, { signal: AbortSignal.timeout(requestTimeout) });
      } catch (error) {
        reason = error.message; // Network errors and timeouts are retried.
      }
      if (response) {
        if (response.ok) return response.json();
        reason = `HTTP ${response.status}`;
        const retryable = response.status === 408 || response.status === 429 || response.status >= 500;
        if (!retryable) throw new Error(`${reason} for ${url}`);
        delay = retryAfter(response);
        if (delay > maxRetryAfter) {
          throw new Error(`${reason}: npm asked to wait ${Math.round(delay / 1000)} s for ${url}`);
        }
      }
      if (attempt >= maxAttempts) throw new Error(`${reason} after ${attempt} attempts for ${url}`);
      await sleep(Math.max(delay, 2000 * 2 ** (attempt - 1)));
    }
  }

  return { getJson };
}

// Unscoped packages share one bulk request; npm only serves scoped ones singly.
export async function fetchDownloads(packages, period, client = createClient()) {
  const base = `https://api.npmjs.org/downloads/point/${period.start}:${period.end}/`;
  const unscoped = packages.filter(name => !name.startsWith('@'));
  const scoped = packages.filter(name => name.startsWith('@'));
  const downloads = {};

  const record = (name, data) => {
    if (!validDownloads(data, name, period)) throw new Error(`Invalid npm statistics for ${name}`);
    downloads[name] = data.downloads;
  };

  if (unscoped.length === 1) {
    record(unscoped[0], await client.getJson(base + unscoped[0]));
  } else if (unscoped.length > 1) {
    const bulk = await client.getJson(base + unscoped.join(','));
    for (const name of unscoped) record(name, bulk?.[name]);
  }
  for (const name of scoped) {
    record(name, await client.getJson(base + encodeURIComponent(name)));
  }
  return Object.fromEntries(Object.keys(downloads).sort().map(name => [name, downloads[name]]));
}

async function readStats() {
  try {
    return JSON.parse(await readFile(statsFile, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function main() {
  const { projects } = JSON.parse(await readFile(projectsFile, 'utf8'));
  const packages = trackedPackages(projects);
  const period = lastCompleteMonth();
  const current = await readStats();

  if (!needsUpdate(current, period, packages)) {
    console.log(`Statistics for ${period.month} are complete; nothing to do.`);
    return;
  }

  const downloads = await fetchDownloads(packages, period);
  const stats = { ...period, updated: new Date().toISOString(), downloads };
  await writeFile(statsFile, JSON.stringify(stats, null, 2) + '\n');
  console.log(`Wrote statistics for ${packages.length} packages, ${period.month}.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(`::warning::npm statistics not updated: ${error.message}`);
    process.exitCode = 1;
  });
}
