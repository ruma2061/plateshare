#!/usr/bin/env node
// Finds an Unsplash photo for each recipe title and saves the match to
// src/resources/data/recipe-photos.json. Safe to stop and rerun: titles that
// already have an entry are skipped.
//
// Run inside the web container (needs UNSPLASH_ACCESS_KEY in .env):
//   docker compose -p plateshare-latest exec web node scripts/fetch-recipe-photos.js --limit 20
// Options: --limit N (default all), --delay ms between searches (default 75000,
// which stays under a new Unsplash app's 50 requests per hour), --retry-misses.

const fs = require('node:fs');
const path = require('node:path');
const pgp = require('pg-promise')();

const root = path.join(__dirname, '..');
const outFile = path.join(root, 'src/resources/data/recipe-photos.json');
const { photoKey, searchQueries, photoScore } = require('../src/recipes/photoMatching');
const UTM = 'utm_source=plateshare&utm_medium=referral';

function readEnvFile() {
  try {
    for (const line of fs.readFileSync(path.join(root, '.env'), 'utf8').split(/\r?\n/)) {
      const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (match && !process.env[match[1]]) process.env[match[1]] = match[2].replace(/^["']|["']$/g, '');
    }
  } catch { /* .env is optional when variables are already set */ }
}

function option(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  if (index === -1) return fallback;
  const value = process.argv[index + 1];
  return value === undefined || value.startsWith('--') ? true : value;
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const withUtm = url => `${url}${url.includes('?') ? '&' : '?'}${UTM}`;

function loadResults() {
  try { return JSON.parse(fs.readFileSync(outFile, 'utf8')); } catch { return {}; }
}

function saveResults(results) {
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  const sorted = Object.fromEntries(Object.entries(results).sort(([a], [b]) => a.localeCompare(b)));
  const temp = `${outFile}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(sorted, null, 1)}\n`);
  fs.renameSync(temp, outFile);
}

async function unsplash(url, key) {
  for (;;) {
    const response = await fetch(url, { headers: { Authorization: `Client-ID ${key}`, 'Accept-Version': 'v1' } });
    const remaining = Number(response.headers.get('x-ratelimit-remaining'));
    if (response.status === 403 && remaining === 0) {
      console.log('  hourly limit reached, waiting 10 min');
      await sleep(10 * 60_000);
      continue;
    }
    if (response.status === 401) throw new Error('Unsplash rejected the access key. Check UNSPLASH_ACCESS_KEY in .env.');
    if (!response.ok) throw new Error(`Unsplash request failed with HTTP ${response.status}`);
    return response.json();
  }
}

async function main() {
  readEnvFile();
  const key = process.env.UNSPLASH_ACCESS_KEY;
  if (!key) throw new Error('Add UNSPLASH_ACCESS_KEY=... to ProjectSourceCode/.env first.');
  const limit = Number(option('limit', Infinity));
  const delay = Number(option('delay', 75000));
  const retryMisses = Boolean(option('retry-misses', false));

  const db = pgp({
    host: process.env.POSTGRES_HOST || 'db',
    port: Number(process.env.POSTGRES_PORT || 5432),
    database: process.env.POSTGRES_DB,
    user: process.env.POSTGRES_USER,
    password: process.env.POSTGRES_PASSWORD,
  });
  // Newest first, matching Discover's default order, so the recipes people see first get photos first.
  const rows = await db.any("SELECT title FROM recipes WHERE coalesce(image_url, '') = '' ORDER BY recipe_id DESC");
  await pgp.end();

  const results = loadResults();
  const seen = new Set();
  const todo = [];
  for (const { title } of rows) {
    const keyName = photoKey(title);
    if (!keyName || seen.has(keyName)) continue;
    seen.add(keyName);
    const existing = results[keyName];
    if (!existing || (retryMisses && existing.none)) todo.push(title);
  }
  const batch = todo.slice(0, limit);
  console.log(`${seen.size} distinct titles, ${seen.size - todo.length} already done, searching ${batch.length} now.`);

  let found = 0;
  for (const [index, title] of batch.entries()) {
    let match = null;
    for (const query of searchQueries(title)) {
      const params = new URLSearchParams({ query: `${query} food`, per_page: '10', orientation: 'landscape', content_filter: 'high' });
      const { results: photos = [] } = await unsplash(`https://api.unsplash.com/search/photos?${params}`, key);
      // Pick the result whose own description names the dish, not just the first one.
      let best = null;
      for (const photo of photos) {
        // alt_description says what is visible, so it counts double; the caption and slug count once.
        const score = 2 * photoScore(title, photo.alt_description || '') + photoScore(title, `${photo.description || ''} ${photo.slug || ''}`);
        if (score >= 2 && (!best || score > best.score)) best = { score, photo };
      }
      if (best) { match = { query, photo: best.photo }; break; }
      await sleep(delay);
    }
    if (match) {
      const { photo } = match;
      // Unsplash asks apps to report when a photo is used.
      if (photo.links?.download_location) await unsplash(photo.links.download_location, key).catch(() => {});
      results[photoKey(title)] = {
        source: 'Unsplash',
        query: match.query,
        id: photo.id,
        alt: photo.alt_description || '',
        credit_name: photo.user?.name || 'an Unsplash photographer',
        credit_url: photo.user?.links?.html ? withUtm(photo.user.links.html) : null,
        page_url: withUtm('https://unsplash.com/'),
        src: `${photo.urls.raw}&w=1200&q=80&fm=jpg&fit=crop`,
        color: photo.color,
      };
      found += 1;
    } else {
      results[photoKey(title)] = { none: true };
    }
    saveResults(results);
    console.log(`[${index + 1}/${batch.length}] ${title} -> ${match ? `"${match.query}"` : 'no match'}`);
    if (index < batch.length - 1) await sleep(delay);
  }
  console.log(`Done. ${found} of ${batch.length} matched. Saved to src/resources/data/recipe-photos.json`);
}

main().catch(error => { console.error(error.message); process.exit(1); });
