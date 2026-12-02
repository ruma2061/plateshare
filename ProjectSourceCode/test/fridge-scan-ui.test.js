const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const sharp = require('sharp');
const { createDatabase } = require('./helpers/database');
const { createSite } = require('./helpers/site');
const { AiUnavailableError } = require('../src/ai/fridgeScan');
const { SCAN_MESSAGES } = require('../src/recipes/ingredientMatch');

// The scan form, the results partial and fridge-scan.js. The scanner is a stub: no network.
let db, site, photo, detectImpl;

before(async () => {
  db = await createDatabase();
  site = await createSite(db, { detectIngredients: async (...args) => detectImpl(...args), scanCooldownMs: 0 });
  photo = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#2f7d4f' } }).jpeg().toBuffer();
});
after(async () => { await site?.close(); await db?.engine.close(); });
beforeEach(async () => {
  detectImpl = async () => ({ ingredients: [], tips: [] });
  await db.engine.exec(`TRUNCATE users, recipes, ingredients RESTART IDENTITY CASCADE;
    INSERT INTO users (username, password_hash) VALUES ('alice', 'hash');
    INSERT INTO recipes (user_id, title, directions) VALUES (1, 'Spinach omelette', 'Whisk and cook');
    INSERT INTO ingredients (name) SELECT UNNEST(ARRAY['Eggs', 'Spinach', 'Cheddar Cheese', 'tomato', 'Milk',
      'Butter', 'Garlic', 'Onion', 'Lemon', 'Rice']);
    INSERT INTO recipe_ingredients (recipe_id, ingredient_id)
      SELECT 1, ingredient_id FROM ingredients WHERE name IN ('Eggs', 'Spinach');`);
});

const detection = (names, tips = []) => ({
  ingredients: names.map(([name, confidence = 'high']) => ({ name, confidence })),
  tips,
});

async function scanPage(client) {
  const form = new FormData();
  form.append('_csrf', client.token);
  form.append('photo', new Blob([photo], { type: 'image/jpeg' }), 'fridge.jpg');
  const response = await client.request('/recipes/pantry/scan', form);
  return { status: response.status, html: await response.text() };
}

const resultsSection = html => html.match(/<section[^>]*data-scan-results[^>]*>[\s\S]*?<\/section>/)?.[0] ?? '';
const tagFor = (html, pattern) => html.match(new RegExp(`<input[^>]*${pattern}[^>]*>`))?.[0] ?? '';

test('the pantry page has a CSRF-protected multipart scan form with the privacy note', async () => {
  const alice = await site.client(1);
  const response = await alice.request('/recipes/pantry');
  assert.equal(response.status, 200);
  const html = await response.text();

  const form = html.match(/<form[^>]*data-fridge-scan[^>]*>[\s\S]*?<\/form>/)?.[0];
  assert.ok(form, 'scan form is rendered');
  assert.match(form, /action="\/recipes\/pantry\/scan"/);
  assert.match(form, /method="post"/);
  assert.match(form, /enctype="multipart\/form-data"/);
  assert.match(form, new RegExp(`<input type="hidden" name="_csrf" value="${alice.token}">`));
  const file = tagFor(form, 'type="file"');
  for (const attribute of ['name="photo"', 'accept="image/\\*"', 'capture="environment"', 'id="fridge-photo"', 'required']) {
    assert.match(file, new RegExp(attribute));
  }
  assert.match(form, /<label class="form-label" for="fridge-photo">/);
  assert.match(form, /Your photo is analyzed by Google Gemini and immediately discarded\. PlateShare never stores it\./);
  assert.match(form, /Google may use free-tier AI requests to improve its products\./);
  assert.match(html, /📷<\/span> Scan my fridge/);

  // The results region exists for live updates but is empty until a scan.
  assert.match(html, /<div class="pantry-scan-region" aria-live="polite" data-scan-region>\s*<\/div>/);
  assert.equal(resultsSection(html), '');

  // Strict CSP: the new script is an external file, with no inline scripts or styles.
  assert.match(html, /<script src="\/resources\/js\/fridge-scan\.js" defer><\/script>/);
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)[^>]*>/);
  assert.doesNotMatch(html, /\sstyle="/);
});

test('an ok scan renders checkbox chips, AI tips and a Find recipes form for the pantry search', async () => {
  detectImpl = async () => detection([
    ['eggs'], ['spinach'], ['milk'], ['butter'], ['garlic'], ['onion'], ['lemon'], ['tomatoes', 'medium'],
    ['rice', 'low'], ['dragon fruit'], ['<img src=x onerror=alert(1)>', 'low'],
  ], ['Make a spinach omelette.', 'Roast tomatoes with <b>garlic</b>.']);
  const alice = await site.client(1);
  const { status, html } = await scanPage(alice);
  assert.equal(status, 200);
  const section = resultsSection(html);
  assert.ok(section, 'results section is rendered');
  assert.match(section, /Fridge scan results/);
  assert.doesNotMatch(section, /role="alert"/);

  // It is an ordinary GET form to the existing pantry search, submitted only by the button.
  assert.match(section, /<form action="\/recipes\/pantry" method="get" data-scan-pick data-max="8">/);
  assert.match(section, /<button class="btn btn-success" type="submit">Find recipes<\/button>/);

  // Matched items: field "have" with the catalog name; the first 8 are pre-checked.
  const boxes = [...section.matchAll(/<input type="checkbox" name="have" value="([^"]+)"( checked)? data-scan-ingredient>/g)]
    .map(([, value, checked]) => [value, Boolean(checked)]);
  assert.deepEqual(boxes, [
    ['Eggs', true], ['Spinach', true], ['Milk', true], ['Butter', true], ['Garlic', true], ['Onion', true],
    ['Lemon', true], ['tomato', true], ['Rice', false],
  ]);
  assert.match(section, /<span class="pantry-scan-confidence">medium<span class="visually-hidden"> confidence<\/span><\/span>/);

  // Unmatched items: disabled, unnamed (never submitted) and labelled.
  const unmatched = [...section.matchAll(/<label class="pantry-scan-chip is-unmatched">([\s\S]*?)<\/label>/g)].map(match => match[1]);
  assert.equal(unmatched.length, 2);
  for (const chip of unmatched) {
    assert.match(chip, /<input type="checkbox" disabled>/);
    assert.match(chip, /not in our catalog/);
  }
  assert.match(unmatched[0], /dragon fruit/);

  // Model output is escaped, never rendered as markup.
  assert.match(unmatched[1], /&lt;img src&#x3D;x onerror&#x3D;alert\(1\)&gt;/);
  assert.doesNotMatch(html, /<img src=x/);
  assert.match(section, /Suggested by AI<\/p>\s*<ul>\s*<li>Make a spinach omelette\.<\/li><li>Roast tomatoes with &lt;b&gt;garlic&lt;\/b&gt;\.<\/li>/);

  // The manual form is still on the page, below the results.
  assert.ok(html.indexOf('data-scan-results') < html.indexOf('id="pantry-ingredients"'));
});

test('the checked chips, submitted as rendered, run the existing pantry search', async () => {
  detectImpl = async () => detection([['eggs'], ['spinach'], ['dragon fruit']]);
  const alice = await site.client(1);
  const { html } = await scanPage(alice);
  const checked = [...resultsSection(html).matchAll(/name="have" value="([^"]+)" checked/g)].map(match => ['have', match[1]]);
  assert.deepEqual(checked, [['have', 'Eggs'], ['have', 'Spinach']]);
  const results = await alice.request(`/recipes/pantry?${new URLSearchParams(checked)}`);
  assert.equal(results.status, 200);
  const page = await results.text();
  assert.match(page, /Spinach omelette/);
  assert.match(page, /You have all the ingredients/);
});

test('a vague detection offers catalog choices even when nothing matched directly', async () => {
  await db.engine.exec(`
    INSERT INTO recipes (user_id, title, directions) VALUES
      (1, 'Orange cooler', 'Stir'), (1, 'Orange punch', 'Stir'), (1, 'Apple spritzer', 'Stir');
    INSERT INTO ingredients (name) VALUES ('Orange Juice'), ('Apple Juice'), ('1 cup orange juice'), ('Pear Juice');
    INSERT INTO recipe_ingredients (recipe_id, ingredient_id)
      SELECT r.recipe_id, i.ingredient_id FROM recipes r CROSS JOIN ingredients i
      WHERE (r.title LIKE 'Orange %' AND i.name IN ('Orange Juice', '1 cup orange juice'))
        OR (r.title = 'Apple spritzer' AND i.name = 'Apple Juice');
  `);
  detectImpl = async () => detection([['bottle of juice'], ['dragon fruit']]);
  const alice = await site.client(1);
  const { status, html } = await scanPage(alice);
  assert.equal(status, 200);
  const section = resultsSection(html);
  assert.match(section, /bottle of juice — Which kind\?/);
  const picker = section.match(/<select[^>]*name="have" data-scan-choice>[\s\S]*?<\/select>/)?.[0] ?? '';
  assert.deepEqual([...picker.matchAll(/<option value="([^"]*)">/g)].map(match => match[1]),
    ['', 'Orange Juice', 'Apple Juice']);
  assert.doesNotMatch(picker, /\bselected\b/);
  assert.match(section, /dragon fruit[\s\S]*not in our catalog/);

  const query = new URLSearchParams([['have', ''], ['have', 'Apple Juice']]);
  const results = await alice.request(`/recipes/pantry?${query}`);
  assert.equal(results.status, 200);
  assert.match(await results.text(), /Apple spritzer/);
});

test('error scans show the message in an alert, with no Find recipes form', async () => {
  detectImpl = async () => { throw new AiUnavailableError('Gemini did not answer.', { reason: 'timeout' }); };
  const alice = await site.client(1);
  const busy = await scanPage(alice);
  assert.equal(busy.status, 503);
  const section = resultsSection(busy.html);
  assert.match(section, /<div class="alert alert-danger" role="alert">\s*The scanner is busy right now\. Add ingredients by hand or try again in a minute\.\s*<\/div>/);
  assert.doesNotMatch(section, /data-scan-pick|Find recipes|type="checkbox"/);
  assert.match(busy.html, /id="pantry-ingredients"/, 'the manual form still works');

  // No catalog matches: the message, then what was spotted (greyed) and the tips.
  detectImpl = async () => detection([['dragon fruit'], ['unicorn steak']], ['Blend a smoothie.']);
  const none = await scanPage(alice);
  assert.equal(none.status, 200);
  const noneSection = resultsSection(none.html);
  assert.ok(noneSection.includes(SCAN_MESSAGES.noMatches.replace("'", '&#x27;')));
  assert.match(noneSection, /alert-danger" role="alert"/);
  assert.equal([...noneSection.matchAll(/pantry-scan-chip is-static is-unmatched/g)].length, 2);
  assert.match(noneSection, /dragon fruit<\/span>\s*<span class="pantry-scan-note">not in our catalog<\/span>/);
  assert.match(noneSection, /Suggested by AI[\s\S]*Blend a smoothie\./);
  assert.doesNotMatch(noneSection, /data-scan-pick|Find recipes|type="checkbox"/);
});

// --- fridge-scan.js, run against a minimal fake DOM ---

const script = readFileSync(path.join(__dirname, '../src/resources/js/fridge-scan.js'), 'utf8');

function fakeElement(props = {}) {
  const listeners = {};
  const attributes = new Map();
  const classes = new Set();
  return {
    hidden: false, disabled: false, checked: false, textContent: '', value: '', dataset: {}, focused: false,
    classList: {
      add: name => classes.add(name),
      remove: name => classes.delete(name),
      toggle: (name, force) => (force ? classes.add(name) : classes.delete(name)),
      contains: name => classes.has(name),
    },
    addEventListener(type, listener) { (listeners[type] ||= []).push(listener); },
    fire(type) {
      const event = { type, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
      (listeners[type] || []).forEach(listener => listener(event));
      return event;
    },
    setAttribute: (name, value) => attributes.set(name, String(value)),
    getAttribute: name => attributes.get(name) ?? null,
    removeAttribute: name => attributes.delete(name),
    focus() { this.focused = true; },
    querySelector: () => null,
    querySelectorAll: () => [],
    ...props,
  };
}

function runScript(elements) {
  const window = fakeElement();
  const urls = [];
  const document = { querySelector: selector => elements[selector] ?? null };
  const URL = { createObjectURL: file => { urls.push(file); return `blob:${file.name}`; }, revokeObjectURL() {} };
  vm.runInNewContext(script, { document, window, URL });
  return { window, urls };
}

test('fridge-scan.js previews the photo, rejects unsupported files and shows a Scanning… state', () => {
  const input = fakeElement({ files: [] });
  const preview = fakeElement({ hidden: true });
  const status = fakeElement();
  const button = fakeElement({ textContent: 'Scan photo' });
  const parts = { '[data-scan-input]': input, '[data-scan-preview]': preview, '[data-scan-status]': status, '[data-scan-submit]': button };
  const form = fakeElement({ querySelector: selector => parts[selector] ?? null });
  const { window, urls } = runScript({ '[data-fridge-scan]': form });

  // No photo: the submit is stopped with a message (the input is also `required`).
  assert.equal(form.fire('submit').defaultPrevented, true);
  assert.match(status.textContent, /Choose a photo/);
  assert.equal(input.focused, true);

  input.files = [{ name: 'fridge.heic', type: 'image/heic', size: 1000 }];
  input.value = 'C:\\fakepath\\fridge.heic';
  input.fire('change');
  assert.equal(input.value, '');
  assert.equal(status.classList.contains('text-danger'), true);
  assert.equal(preview.hidden, true);

  input.files = [{ name: 'huge.jpg', type: 'image/jpeg', size: 5 * 1024 * 1024 + 1 }];
  input.fire('change');
  assert.match(status.textContent, /up to 5 MB/);

  input.files = [{ name: 'fridge.jpg', type: 'image/jpeg', size: 2000 }];
  input.fire('change');
  assert.equal(preview.hidden, false);
  assert.equal(preview.src, 'blob:fridge.jpg');
  assert.equal(urls.length, 1);
  assert.equal(status.textContent, 'fridge.jpg is ready to scan.');
  assert.equal(status.classList.contains('text-danger'), false);

  assert.equal(form.fire('submit').defaultPrevented, false);
  assert.equal(button.disabled, true);
  assert.equal(button.textContent, 'Scanning…');
  assert.equal(form.getAttribute('aria-busy'), 'true');
  assert.equal(form.fire('submit').defaultPrevented, true, 'a double submit is ignored');

  window.fire('pageshow');
  assert.equal(button.disabled, false);
  assert.equal(button.textContent, 'Scan photo');
  assert.equal(form.getAttribute('aria-busy'), null);
});

test('fridge-scan.js counts clarified choices alongside checkboxes and blocks empty searches', () => {
  const boxes = Array.from({ length: 10 }, (_, index) => fakeElement({ checked: index < 8 }));
  const choice = fakeElement({ checked: undefined });
  const status = fakeElement();
  const title = fakeElement();
  const form = fakeElement({
    dataset: { max: '8' },
    querySelector: selector => (selector === '[data-scan-pick-status]' ? status : null),
    querySelectorAll: selector => (selector === '[data-scan-ingredient]' ? boxes : [choice]),
  });
  runScript({ '[data-scan-pick]': form, '[data-scan-results-title]': title });

  const disabled = () => boxes.map((box, index) => (box.disabled ? index : null)).filter(index => index !== null);
  assert.equal(title.focused, true, 'focus moves to the results after a scan');
  assert.deepEqual(disabled(), [8, 9]);
  assert.equal(choice.disabled, true);
  assert.match(status.textContent, /8 of 8 picked/);

  boxes[0].checked = false;
  boxes[0].fire('change');
  assert.deepEqual(disabled(), []);
  assert.equal(status.textContent, '7 of 8 picked.');
  assert.equal(choice.disabled, false);

  choice.value = 'Orange Juice';
  choice.fire('change');
  assert.deepEqual(disabled(), [0, 8, 9]);
  assert.equal(choice.disabled, false, 'a filled choice can still be cleared at the limit');

  assert.equal(form.fire('submit').defaultPrevented, false);
  boxes.forEach(box => { box.checked = false; });
  boxes[0].fire('change');
  assert.equal(form.fire('submit').defaultPrevented, false, 'a clarification alone is enough to search');
  choice.value = '';
  choice.fire('change');
  const submit = form.fire('submit');
  assert.equal(submit.defaultPrevented, true);
  assert.match(status.textContent, /at least one ingredient/);
  assert.equal(status.classList.contains('text-danger'), true);
  assert.equal(boxes[0].focused, true);
});
