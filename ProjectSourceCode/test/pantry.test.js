const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { createDatabase } = require('./helpers/database');
const { createSite } = require('./helpers/site');

let db, site;
before(async () => {
  db = await createDatabase();
  site = await createSite(db);
});
after(async () => { await site?.close(); await db?.engine.close(); });
beforeEach(async () => {
  await db.engine.exec(`
    TRUNCATE users, recipes, ingredients RESTART IDENTITY CASCADE;
    INSERT INTO users (username, password_hash, is_private) VALUES ('viewer', 'hash', false), ('privatecook', 'hash', true);
    INSERT INTO recipes (user_id, title, directions, image_url) VALUES
      (1, 'One-pot rice', 'Cook', 'https://example.com/one-pot-rice.jpg'), (1, 'Lemon rice', 'Cook', NULL),
      (1, 'Carrot soup', 'Cook', NULL), (2, 'Private paella', 'Cook', NULL);
    INSERT INTO ingredients (name) VALUES ('Rice'), ('Lemon'), ('Carrot');
    INSERT INTO recipe_ingredients (recipe_id, ingredient_id) VALUES (1, 1), (2, 1), (2, 2), (3, 3), (4, 1);
    INSERT INTO follow_requests (requester_id, recipient_id) VALUES (1, 2);
  `);
});

test('pantry matches ingredient names and lists missing items, with complete matches first', async () => {
  const guest = await site.client();
  assert.equal((await guest.request('/recipes/pantry')).headers.get('location'), '/login');
  const viewer = await site.client(1);
  const result = await viewer.request('/recipes/pantry?have=RICE,%20rice');
  assert.equal(result.status, 200);
  const html = await result.text();
  assert.ok(html.includes('One-pot rice'));
  assert.ok(html.indexOf('One-pot rice') < html.indexOf('Lemon rice'));
  assert.match(html, /Lemon rice[\s\S]*Missing[\s\S]*<li>Lemon<\/li>/);
  assert.match(html, /src="https:\/\/example\.com\/one-pot-rice\.jpg"/);
  assert.doesNotMatch(html, /\/resources\/images\/recipes\//);
  assert.match(html, /data-recipe-photo/);
  assert.doesNotMatch(html, /Carrot soup|Private paella/);
});

test('pending followers gain pantry results only after approval', async () => {
  const viewer = await site.client(1);
  assert.doesNotMatch(await (await viewer.request('/recipes/pantry?have=rice')).text(), /Private paella/);
  await db.none('INSERT INTO follows (follower_id, following_id) VALUES (1, 2)');
  try {
    assert.match(await (await viewer.request('/recipes/pantry?have=rice')).text(), /Private paella/);
  } finally {
    await db.none('DELETE FROM follows WHERE follower_id = 1 AND following_id = 2');
  }
});

test('case variants count once whether on hand or missing', async () => {
  await db.engine.exec(`INSERT INTO ingredients (name) VALUES ('RICE'), ('LEMON');
    INSERT INTO recipe_ingredients (recipe_id, ingredient_id)
    SELECT 2, ingredient_id FROM ingredients WHERE name IN ('RICE', 'LEMON')`);
  const viewer = await site.client(1);
  const html = await (await viewer.request('/recipes/pantry?have=rice')).text();
  assert.match(html, /Lemon rice[\s\S]*1 on hand · 1 missing/);
  assert.doesNotMatch(html, /<li>LEMON<\/li>\s*<li>Lemon<\/li>/);
});

test('normalization keeps distinct ingredient names when PostgreSQL distinguishes them', async () => {
  await db.engine.exec(`INSERT INTO ingredients (name) VALUES ('ΣΟΣ');
    INSERT INTO recipe_ingredients (recipe_id, ingredient_id) SELECT 3, ingredient_id FROM ingredients WHERE name = 'ΣΟΣ'`);
  const viewer = await site.client(1);
  const query = new URLSearchParams({ have: 'ΣΟΣ, σος' });
  assert.match(await (await viewer.request(`/recipes/pantry?${query}`)).text(), /Carrot soup/);
});

test('pantry rejects malformed ingredient lists and renders an empty result for unmatched names', async () => {
  const viewer = await site.client(1);
  for (const query of ['have[a]=rice', 'have=a,b,c,d,e,f,g,h,i', 'have=%00']) {
    assert.equal((await viewer.request('/recipes/pantry?' + query)).status, 400);
  }
  const response = await viewer.request('/recipes/pantry?have=flour');
  assert.equal(response.status, 200);
  assert.match(await response.text(), /No recipes match these ingredients/);
});

test('pagination keeps the ingredient search and does not repeat recipes', async () => {
  await db.none(`WITH new_recipes AS (
      INSERT INTO recipes (user_id, title, directions)
      SELECT 1, 'Weeknight rice ' || n, 'Cook' FROM generate_series(1, 14) n
      RETURNING recipe_id
    )
    INSERT INTO recipe_ingredients (recipe_id, ingredient_id)
    SELECT recipe_id, 1 FROM new_recipes`);
  const viewer = await site.client(1);
  const first = await (await viewer.request('/recipes/pantry?have=rice')).text();
  const second = await (await viewer.request('/recipes/pantry?have=rice&page=2')).text();
  assert.match(first, /href="\/recipes\/pantry\?have(?:=|&#x3D;)rice&amp;page(?:=|&#x3D;)2" rel="next"/);
  assert.match(first, /Weeknight rice 14/);
  assert.doesNotMatch(second, /Weeknight rice 14/);
  assert.match(second, /One-pot rice/);

  const clamped = await viewer.request('/recipes/pantry?have=rice&page=999');
  assert.equal(clamped.status, 200);
  const clampedHtml = await clamped.text();
  assert.match(clampedHtml, /One-pot rice/);
  assert.match(clampedHtml, /rel="prev"/);
  assert.doesNotMatch(clampedHtml, /rel="next"/);
});

test('pantry returns specific validation messages per error type and supports 8 distinct items', async () => {
  const viewer = await site.client(1);

  // Repeated `have` fields come from the fridge-scan checkboxes and are joined into one list.
  const repeatedParam = await viewer.request('/recipes/pantry?have=rice&have=lemon');
  assert.equal(repeatedParam.status, 200);
  const repeatedHtml = await repeatedParam.text();
  assert.match(repeatedHtml, /value="rice, lemon"/);
  assert.match(repeatedHtml, /One-pot rice/);

  const nestedParam = await viewer.request('/recipes/pantry?have[a]=rice');
  assert.equal(nestedParam.status, 400);
  assert.match(await nestedParam.text(), /single comma-separated list/);

  const tooManyRepeated = await viewer.request(`/recipes/pantry?${[...'abcdefghi'].map(name => `have=${name}`).join('&')}`);
  assert.equal(tooManyRepeated.status, 400);
  assert.match(await tooManyRepeated.text(), /up to 8 ingredient names/);

  const nullByte = await viewer.request('/recipes/pantry?have=rice%00');
  assert.equal(nullByte.status, 400);
  assert.match(await nullByte.text(), /null characters/);

  const tooLong = await viewer.request(`/recipes/pantry?have=${'a,'.repeat(151)}`);
  assert.equal(tooLong.status, 400);
  assert.match(await tooLong.text(), /300 characters or less/);

  const longItem = await viewer.request(`/recipes/pantry?have=${'a'.repeat(101)}`);
  assert.equal(longItem.status, 400);
  assert.match(await longItem.text(), /Each ingredient name must be 100 characters or less/);

  const tooMany = await viewer.request('/recipes/pantry?have=a,b,c,d,e,f,g,h,i');
  assert.equal(tooMany.status, 400);
  assert.match(await tooMany.text(), /up to 8 ingredient names/);

  const eightDistinct = await viewer.request('/recipes/pantry?have=rice,RICE,b,c,d,e,f,g,h');
  assert.equal(eightDistinct.status, 200);
  assert.match(await eightDistinct.text(), /One-pot rice/);
});
