const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const sharp = require('sharp');
const { createDatabase } = require('./helpers/database');
const { createSite } = require('./helpers/site');
const { AiUnavailableError } = require('../src/ai/fridgeScan');
const {
  matchIngredientNames, buildScanViewModel, SCAN_MESSAGES,
} = require('../src/recipes/ingredientMatch');

// The route gets a stub scanner, so these tests never touch the network.
let db, site, photo, detectImpl;
const scannerCalls = [];
async function detectIngredientsStub(...args) {
  scannerCalls.push(args);
  return detectImpl(...args);
}

const CATALOG = ['Eggs', 'Spinach', 'Cheddar Cheese', 'tomato', 'Milk', 'Butter', 'Peanut Butter',
  'Garlic', 'Onion', 'Carrots', 'Lemon', 'Rice', 'Chicken', 'Head Lettuce', 'Hamburger', 'Eggplant'];

before(async () => {
  db = await createDatabase();
  site = await createSite(db, { detectIngredients: detectIngredientsStub, scanCooldownMs: 0 });
  // A large photo carrying EXIF data that must not reach the scanner.
  photo = await sharp({ create: { width: 2000, height: 1500, channels: 3, background: '#2f7d4f' } })
    .withExif({ IFD0: { Copyright: 'alice-private-exif', ImageDescription: 'alice@example.com' } })
    .jpeg().toBuffer();
});
after(async () => { await site?.close(); await db?.engine.close(); });
beforeEach(async () => {
  scannerCalls.length = 0;
  detectImpl = async () => ({ ingredients: [], tips: [] });
  await db.engine.exec(`TRUNCATE users, recipes, ingredients RESTART IDENTITY CASCADE;
    INSERT INTO users (username, password_hash) VALUES ('alice', 'hash');
    INSERT INTO recipes (user_id, title, directions) VALUES (1, 'Spinach omelette', 'Whisk and cook');
    INSERT INTO ingredients (name) SELECT UNNEST(ARRAY[${CATALOG.map(name => `'${name}'`).join(', ')}]);
    INSERT INTO recipe_ingredients (recipe_id, ingredient_id)
      SELECT 1, ingredient_id FROM ingredients WHERE name IN ('Eggs', 'Spinach');`);
});

function scanForm(client, { buffer = photo, type = 'image/jpeg', filename = 'fridge.jpg', csrf = client.token } = {}) {
  const form = new FormData();
  if (csrf !== null) form.append('_csrf', csrf);
  if (buffer !== null) form.append('photo', new Blob([buffer], { type }), filename);
  return form;
}

const scanJson = (client, options, headers = {}) =>
  client.request('/recipes/pantry/scan', scanForm(client, options), { accept: 'application/json', ...headers });

const detection = (names, tips = []) => ({
  ingredients: names.map(entry => (Array.isArray(entry) ? { name: entry[0], confidence: entry[1] } : { name: entry, confidence: 'high' })),
  tips,
});

test('a scan re-encodes the photo, matches the catalog, and returns the scan view model', async () => {
  detectImpl = async () => detection([
    ['tomatoes', 'medium'], ['eggs', 'high'], ['sharp cheddar cheese', 'high'], ['dragon fruit', 'high'], ['spinach', 'low'],
  ], ['Make a spinach and cheddar omelette.', 'Roast the tomatoes with garlic.']);
  const alice = await site.client(1);

  const response = await scanJson(alice);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  const { scan } = await response.json();
  assert.deepEqual(scan, {
    status: 'ok',
    message: null,
    ingredients: [
      { detected: 'eggs', catalogName: 'Eggs', matched: true, checked: true, confidence: 'high' },
      { detected: 'sharp cheddar cheese', catalogName: 'Cheddar Cheese', matched: true, checked: true, confidence: 'high' },
      { detected: 'tomatoes', catalogName: 'tomato', matched: true, checked: true, confidence: 'medium' },
      { detected: 'spinach', catalogName: 'Spinach', matched: true, checked: true, confidence: 'low' },
      { detected: 'dragon fruit', catalogName: null, matched: false, checked: false, confidence: 'high' },
    ],
    tips: ['Make a spinach and cheddar omelette.', 'Roast the tomatoes with garlic.'],
  });

  // The scanner gets only a re-encoded JPEG: no options, no user data, no EXIF, max 1024 px.
  assert.equal(scannerCalls.length, 1);
  assert.equal(scannerCalls[0].length, 1);
  const [sent] = scannerCalls[0];
  assert.ok(Buffer.isBuffer(sent));
  const metadata = await sharp(sent).metadata();
  assert.equal(metadata.format, 'jpeg');
  assert.equal(metadata.width, 1024);
  assert.equal(metadata.height, 768);
  assert.equal(metadata.exif, undefined);
  for (const secret of ['alice', 'alice@example.com', 'alice-private-exif']) {
    assert.equal(sent.includes(secret), false, `scanner payload must not contain ${secret}`);
  }

  // The HTML form post renders the existing pantry page.
  const page = await alice.request('/recipes/pantry/scan', scanForm(alice));
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Cook with what you have/);
});

test('checked catalog names work in the existing pantry search', async () => {
  detectImpl = async () => detection(['eggs', 'spinach']);
  const alice = await site.client(1);
  const { scan } = await (await scanJson(alice)).json();
  const query = new URLSearchParams(scan.ingredients.filter(item => item.checked).map(item => ['have', item.catalogName]));
  const results = await alice.request(`/recipes/pantry?${query}`);
  assert.equal(results.status, 200);
  const html = await results.text();
  assert.match(html, /Spinach omelette/);
  assert.match(html, /You have all the ingredients/);
});

test('unknown or hallucinated ingredients stay unmatched, and near-misses are not forced', async () => {
  detectImpl = async () => detection(['eggs', 'unicorn steak', 'ham', 'egg', 'peanut butter', 'butter', 'lettuce', '100%']);
  const alice = await site.client(1);
  const { scan } = await (await scanJson(alice)).json();
  const byName = Object.fromEntries(scan.ingredients.map(item => [item.detected, item]));
  assert.equal(byName['unicorn steak'].matched, false);
  assert.equal(byName['unicorn steak'].catalogName, null);
  assert.equal(byName['unicorn steak'].checked, false);
  assert.equal(byName.ham.matched, false, 'ham must not become hamburger');
  assert.equal(byName['100%'].matched, false, 'LIKE wildcards are escaped');
  assert.equal(byName['peanut butter'].catalogName, 'Peanut Butter');
  assert.equal(byName.butter.catalogName, 'Butter');
  assert.equal(byName.lettuce.catalogName, 'Head Lettuce');
  // "egg" maps to "Eggs" too; the duplicate is merged into the first, so "Eggs" appears once.
  assert.equal(scan.ingredients.filter(item => item.catalogName === 'Eggs').length, 1);
  assert.equal(scan.ingredients.some(item => item.catalogName === 'Eggplant'), false);
});

test('at most 8 matched ingredients are pre-checked', async () => {
  detectImpl = async () => detection([
    ['rice', 'low'], ['eggs', 'high'], ['spinach', 'high'], ['milk', 'medium'], ['butter', 'high'],
    ['garlic', 'medium'], ['onion', 'high'], ['carrots', 'low'], ['lemon', 'high'], ['chicken', 'medium'],
  ]);
  const alice = await site.client(1);
  const { scan } = await (await scanJson(alice)).json();
  assert.equal(scan.status, 'ok');
  assert.equal(scan.ingredients.length, 10);
  assert.ok(scan.ingredients.every(item => item.matched));
  assert.equal(scan.ingredients.filter(item => item.checked).length, 8);
  assert.deepEqual(scan.ingredients.map(item => item.confidence),
    ['high', 'high', 'high', 'high', 'high', 'medium', 'medium', 'medium', 'low', 'low']);
  assert.deepEqual(scan.ingredients.filter(item => !item.checked).map(item => item.detected), ['rice', 'carrots']);
});

test('non-image, corrupt, oversized and missing uploads are rejected before the scanner', async () => {
  const alice = await site.client(1);
  const cases = [
    [{ buffer: Buffer.from('not a photo'), type: 'text/plain', filename: 'notes.txt' }, SCAN_MESSAGES.badPhoto],
    [{ buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), type: 'image/svg+xml', filename: 'x.svg' }, SCAN_MESSAGES.badPhoto],
    [{ buffer: Buffer.from('definitely not jpeg bytes'), type: 'image/jpeg' }, SCAN_MESSAGES.badPhoto],
    [{ buffer: Buffer.alloc(5 * 1024 * 1024 + 1, 1), type: 'image/jpeg' }, SCAN_MESSAGES.badPhoto],
    [{ buffer: null }, SCAN_MESSAGES.noPhoto],
  ];
  for (const [options, message] of cases) {
    const response = await scanJson(alice, options);
    assert.equal(response.status, 400);
    assert.deepEqual((await response.json()).scan, { status: 'error', message, ingredients: [], tips: [] });
  }
  const page = await alice.request('/recipes/pantry/scan', scanForm(alice, { buffer: Buffer.from('x'), type: 'text/plain' }));
  assert.equal(page.status, 400);
  assert.match(await page.text(), /Cook with what you have/);
  assert.equal(scannerCalls.length, 0);
});

test('scanner failures become a friendly error view model, never a 500', async () => {
  const alice = await site.client(1);
  for (const failure of [
    new AiUnavailableError('Gemini did not answer.', { reason: 'timeout' }),
    new AiUnavailableError('AI_API_KEY is not set.', { reason: 'not_configured' }),
    new Error('something unexpected'),
  ]) {
    detectImpl = async () => { throw failure; };
    const response = await scanJson(alice);
    assert.equal(response.status, 503);
    assert.deepEqual((await response.json()).scan, {
      status: 'error',
      message: 'The scanner is busy right now. Add ingredients by hand or try again in a minute.',
      ingredients: [],
      tips: [],
    });
  }
  const page = await alice.request('/recipes/pantry/scan', scanForm(alice));
  assert.equal(page.status, 503);
  assert.match(await page.text(), /Cook with what you have/);
});

test('a scan with no catalog matches explains what to do next', async () => {
  detectImpl = async () => detection(['dragon fruit', 'unicorn steak'], ['Blend a smoothie.']);
  const alice = await site.client(1);
  const response = await scanJson(alice);
  assert.equal(response.status, 200);
  const { scan } = await response.json();
  assert.equal(scan.status, 'error');
  assert.equal(scan.message, "We didn't spot any ingredients we know. Add them by hand below.");
  assert.deepEqual(scan.ingredients.map(item => [item.detected, item.matched, item.checked]),
    [['dragon fruit', false, false], ['unicorn steak', false, false]]);
  assert.deepEqual(scan.tips, ['Blend a smoothie.']);

  detectImpl = async () => ({ ingredients: [], tips: [] });
  assert.equal((await (await scanJson(alice)).json()).scan.message, SCAN_MESSAGES.noMatches);
});

test('missing or wrong CSRF tokens and cross-origin posts are rejected', async () => {
  const alice = await site.client(1);
  assert.equal((await alice.request('/recipes/pantry/scan', scanForm(alice, { csrf: null }))).status, 403);
  assert.equal((await alice.request('/recipes/pantry/scan', scanForm(alice, { csrf: 'f'.repeat(64) }))).status, 403);
  assert.equal((await alice.request('/recipes/pantry/scan', scanForm(alice, { csrf: null }), { 'x-csrf-token': 'bad' })).status, 403);
  assert.equal((await alice.request('/recipes/pantry/scan', scanForm(alice), { origin: 'https://evil.example' })).status, 403);
  assert.equal((await alice.request('/recipes/pantry/scan', scanForm(alice), { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal(scannerCalls.length, 0);
});

test('logged-out users are redirected to login, or get a 401 as JSON', async () => {
  const guest = await site.client();
  const page = await guest.request('/recipes/pantry/scan', scanForm(guest, { csrf: 'x' }));
  assert.equal(page.status, 302);
  assert.equal(page.headers.get('location'), '/login');
  const json = await scanJson(guest, { csrf: 'x' });
  assert.equal(json.status, 401);
  assert.equal(scannerCalls.length, 0);
});

test('a scan writes no files and no database rows', async () => {
  detectImpl = async () => detection(['eggs', 'spinach', 'dragon fruit'], ['Make an omelette.']);
  const alice = await site.client(1);

  const countRows = async () => {
    const tables = await db.any(`SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name`);
    const counts = {};
    for (const { table_name: table } of tables) {
      counts[table] = (await db.one(`SELECT COUNT(*)::int AS n FROM "${table}"`)).n;
    }
    return counts;
  };

  const writes = [];
  const patched = [
    [fs, 'writeFile'], [fs, 'writeFileSync'], [fs, 'appendFile'], [fs, 'appendFileSync'],
    [fs, 'createWriteStream'], [fs, 'copyFile'], [fs, 'copyFileSync'], [fs, 'rename'], [fs, 'renameSync'],
    [fs.promises, 'writeFile'], [fs.promises, 'appendFile'], [fs.promises, 'copyFile'], [fs.promises, 'rename'],
  ].map(([target, name]) => {
    const original = target[name];
    target[name] = function recordWrite(file, ...rest) {
      writes.push(`${name}:${String(file)}`);
      return original.call(this, file, ...rest);
    };
    return () => { target[name] = original; };
  });

  const beforeCounts = await countRows();
  try {
    const response = await scanJson(alice);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).scan.status, 'ok');
    const page = await alice.request('/recipes/pantry/scan', scanForm(alice));
    assert.equal(page.status, 200);
  } finally {
    patched.forEach(restore => restore());
  }
  assert.deepEqual(writes, []);
  assert.deepEqual(await countRows(), beforeCounts);
});

test('each user can scan once per cooldown window', async () => {
  const cooldownSite = await createSite(db, { detectIngredients: detectIngredientsStub, scanCooldownMs: 60_000 });
  try {
    detectImpl = async () => detection(['eggs']);
    const alice = await cooldownSite.client(1);
    // A forged request without CSRF is rejected without using up the cooldown.
    assert.equal((await scanJson(alice, { csrf: null })).status, 403);
    const first = await scanJson(alice);
    assert.equal(first.status, 200);
    const second = await scanJson(alice);
    assert.equal(second.status, 429);
    assert.ok(Number(second.headers.get('retry-after')) > 0);
    assert.deepEqual((await second.json()).scan, {
      status: 'error', message: SCAN_MESSAGES.cooldown, ingredients: [], tips: [],
    });
    assert.equal(scannerCalls.length, 1);
  } finally {
    await cooldownSite.close();
  }
});

test('matching uses one query for the whole batch: exact, then plural, then conservative fuzzy', async () => {
  const queries = [];
  const countingDb = { any: (...args) => { queries.push(args); return db.any(...args); } };
  const names = ['EGGS', 'tomatoes', 'carrot', 'fresh spinach', 'sharp cheddar cheese', 'lettuce',
    'peanut butter', 'ham', 'egg', 'cheddar', 'garlic bread'];
  const matches = await matchIngredientNames(countingDb, names);
  assert.equal(queries.length, 1);
  assert.deepEqual(matches.map(match => [match.detected, match.catalogName]), [
    ['eggs', 'Eggs'], // exact, case-insensitive
    ['tomatoes', 'tomato'], // plural -> singular
    ['carrot', 'Carrots'], // singular -> plural
    ['fresh spinach', 'Spinach'], // fuzzy: descriptor ignored
    ['sharp cheddar cheese', 'Cheddar Cheese'],
    ['lettuce', 'Head Lettuce'],
    ['peanut butter', 'Peanut Butter'],
    ['ham', null], // never "Hamburger"
    ['egg', 'Eggs'], // never "Eggplant"
    ['cheddar', null], // "cheese" changes the food name, so it is not dropped or added
    ['garlic bread', null], // never plain "Garlic"
  ]);
  assert.deepEqual(await matchIngredientNames(countingDb, []), []);
  assert.equal(queries.length, 1, 'no query when there is nothing to match');
});

test('the view model sorts, dedupes and caps without trusting the detection shape', () => {
  const scan = buildScanViewModel({
    ingredients: [
      { name: 'Eggs', confidence: 'low' }, { name: 'spinach', confidence: 'bogus' }, { name: '' }, null,
      { name: 'eggs', confidence: 'high' }, { name: 'kale', confidence: 'high' },
    ],
    tips: ['one', 7, 'two', 'three'],
  }, [
    { detected: 'eggs', catalogName: 'Eggs' }, { detected: 'spinach', catalogName: 'Spinach' },
    { detected: 'kale', catalogName: null },
  ], { maxChecked: 1 });
  assert.deepEqual(scan, {
    status: 'ok',
    message: null,
    ingredients: [
      { detected: 'eggs', catalogName: 'Eggs', matched: true, checked: true, confidence: 'high' },
      { detected: 'spinach', catalogName: 'Spinach', matched: true, checked: false, confidence: 'low' },
      { detected: 'kale', catalogName: null, matched: false, checked: false, confidence: 'high' },
    ],
    tips: ['one', 'two'],
  });
});
