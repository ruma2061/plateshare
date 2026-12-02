const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { createDatabase, applySchema } = require('./helpers/database');
const { createSite } = require('./helpers/site');
const { presentRecipe } = require('../src/recipes/presentation');

let db, site, image;
before(async () => {
  db = await createDatabase();
  site = await createSite(db);
  image = await sharp({ create: { width: 1800, height: 900, channels: 3, background: '#226149' } })
    .withMetadata().png().toBuffer();
});
after(async () => { await site?.close(); await db?.engine.close(); });
beforeEach(async () => {
  await db.engine.exec(`TRUNCATE users, recipes, ingredients RESTART IDENTITY CASCADE;
    INSERT INTO users (username, password_hash) VALUES ('alice', 'hash'), ('bob', 'hash');
    INSERT INTO recipes (user_id, title, directions, image_url)
    VALUES (1, 'Original Soup', 'Simmer', 'https://example.com/soup.jpg');`);
});

function photoForm(client, { buffer = image, type = 'image/png', ...fields } = {}) {
  const form = new FormData();
  for (const [name, value] of Object.entries({
    _csrf: client.token || '', title: 'Green Soup', directions: 'Simmer well',
    'ingredient_name[]': 'Spinach', 'ingredient_quantity[]': '200', 'ingredient_unit[]': 'g', ...fields,
  })) form.append(name, value);
  if (buffer !== null) form.append('recipe_photo', new Blob([buffer], { type }), 'dish.png');
  return form;
}

test('an uploaded recipe photo is stored separately and served as a resized JPEG', async () => {
  const alice = await site.client(1);
  const newRecipe = await (await alice.request('/recipes/new')).text();
  assert.match(newRecipe, /enctype="multipart\/form-data"/);
  assert.match(newRecipe, /type="file"[^>]*name="recipe_photo"/);
  const response = await alice.request('/recipes/new', photoForm(alice));
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('location'), '/recipes/2#rating');

  const record = await db.one(`SELECT image_url, octet_length(photo_bytes) AS size
    FROM recipes JOIN recipe_photos USING (recipe_id) WHERE recipe_id = 2`);
  assert.equal(record.image_url, '/recipes/2/photo');
  assert.ok(record.size > 0);
  const detail = await (await alice.request('/recipes/2')).text();
  assert.match(detail, /src="\/recipes\/2\/photo"/);
  const served = await alice.request(record.image_url);
  assert.equal(served.status, 200);
  assert.equal(served.headers.get('content-type'), 'image/jpeg');
  assert.equal(served.headers.get('cache-control'), 'private, no-store');
  assert.equal(served.headers.get('x-content-type-options'), 'nosniff');
  const metadata = await sharp(Buffer.from(await served.arrayBuffer())).metadata();
  assert.equal(metadata.format, 'jpeg');
  assert.equal(metadata.width, 1600);
  assert.equal(metadata.height, 800);
  assert.equal(metadata.exif, undefined);
});

test('the photo route enforces current visibility and uploads require ownership and CSRF', async () => {
  const alice = await site.client(1);
  const bob = await site.client(2);
  const guest = await site.client();
  assert.equal((await guest.request('/recipes/1/edit', photoForm(guest))).headers.get('location'), '/login');
  assert.equal((await bob.request('/recipes/1/edit', photoForm(bob))).status, 403);
  assert.equal((await alice.request('/recipes/1/edit', photoForm(alice, { _csrf: bob.token }))).status, 403);
  assert.equal((await alice.request('/recipes/1/edit', photoForm(alice))).status, 303);
  assert.equal((await guest.request('/recipes/1/photo')).headers.get('location'), '/login');
  assert.equal((await bob.request('/recipes/1/photo')).status, 200);
  await db.none('UPDATE users SET is_private = TRUE WHERE user_id = 1');
  await db.none('INSERT INTO follow_requests (requester_id, recipient_id) VALUES (2, 1)');
  assert.equal((await bob.request('/recipes/1/photo')).status, 404);
  assert.equal((await alice.request('/recipes/1/photo')).status, 200);
  await db.none('INSERT INTO follows VALUES (2, 1)');
  assert.equal((await bob.request('/recipes/1/photo')).status, 200);
  await db.none('DELETE FROM follows');
  assert.equal((await bob.request('/recipes/1/photo')).status, 404);
});

test('editing preserves the current photo, supports replacement, and removes stale bytes', async () => {
  const alice = await site.client(1);
  const edit = fields => alice.request('/recipes/1/edit', photoForm(alice, fields));
  const initialEditHtml = await (await alice.request('/recipes/1/edit')).text();
  assert.match(initialEditHtml, /name="image_url"[^>]*value="https:\/\/example\.com\/soup\.jpg"/);
  assert.equal((await edit({ buffer: null })).status, 303);
  assert.equal((await db.one('SELECT image_url FROM recipes WHERE recipe_id = 1')).image_url, 'https://example.com/soup.jpg');
  assert.equal((await edit({ image_url: 'https://example.com/soup.jpg' })).status, 303);
  const uploaded = Buffer.from(await (await alice.request('/recipes/1/photo')).arrayBuffer());
  const form = await (await alice.request('/recipes/1/edit')).text();
  assert.match(form, /src="\/recipes\/1\/photo"/);
  assert.match(form, /name="image_url"[^>]*value=""/);
  assert.equal((await edit({ buffer: null, title: 'New title' })).status, 303);
  assert.deepEqual(Buffer.from(await (await alice.request('/recipes/1/photo')).arrayBuffer()), uploaded);
  const replacement = await sharp({ create: { width: 500, height: 500, channels: 3, background: '#ffdb00' } }).webp().toBuffer();
  assert.equal((await edit({ buffer: replacement, type: 'image/webp' })).status, 303);
  assert.notDeepEqual(Buffer.from(await (await alice.request('/recipes/1/photo')).arrayBuffer()), uploaded);
  assert.equal((await edit({ buffer: null, remove_photo: '1', image_url: 'https://example.com/green-soup.jpg' })).status, 303);
  assert.equal((await db.one('SELECT image_url FROM recipes WHERE recipe_id = 1')).image_url, 'https://example.com/green-soup.jpg');
  assert.equal((await alice.request('/recipes/1/photo')).status, 404);
  assert.equal(await db.oneOrNone('SELECT recipe_id FROM recipe_photos WHERE recipe_id = 1'), null);
  assert.equal((await edit({ buffer: null, remove_photo: '1' })).status, 303);
  assert.equal((await db.one('SELECT image_url FROM recipes WHERE recipe_id = 1')).image_url, null);
});

test('invalid uploads retain entered text without changing the recipe', async () => {
  const alice = await site.client(1);
  const fields = { title: 'Retained title' };
  const forms = [
    photoForm(alice, { ...fields, buffer: Buffer.from('<svg/>'), type: 'image/svg+xml' }),
    photoForm(alice, { ...fields, buffer: Buffer.from('<svg/>'), type: 'image/png' }),
    photoForm(alice, { ...fields, buffer: Buffer.alloc(5 * 1024 * 1024 + 1) }),
    photoForm(alice, fields),
  ];
  forms.at(-1).append('recipe_photo', new Blob([image], { type: 'image/png' }), 'other.png');
  for (const form of forms) {
    const response = await alice.request('/recipes/1/edit', form);
    assert.equal(response.status, 400);
    const html = await response.text();
    assert.match(html, /Choose a valid JPG, PNG, or WebP photo up to 5 MB/);
    assert.match(html, /value="Retained title"/);
    assert.match(html, /Select your photo again/);
    assert.match(html, /https:\/\/example.com\/soup.jpg/);
    assert.equal((await db.one('SELECT title FROM recipes WHERE recipe_id = 1')).title, 'Original Soup');
  }
});

test('a local photo reference must match the exact recipe path', () => {
  const recipe = { recipe_id: 1, title: 'Green Soup' };
  assert.equal(presentRecipe({ ...recipe, image_url: '/recipes/1/photo' }).image_url, '/recipes/1/photo');
  for (const image_url of ['/recipes/2/photo', '/recipes/01/photo', '/recipes/1/photo?x=y', '//example.com/recipe.jpg']) {
    assert.notEqual(presentRecipe({ ...recipe, image_url }).image_url, image_url);
  }
});

test('the photo migration is repeatable and deleting a recipe removes its photo', async () => {
  const alice = await site.client(1);
  assert.equal((await alice.request('/recipes/1/edit', photoForm(alice))).status, 303);
  await applySchema(db.engine);
  assert.equal((await alice.request('/recipes/1/photo')).status, 200);
  await db.none('DELETE FROM recipes WHERE recipe_id = 1');
  assert.equal(await db.oneOrNone('SELECT recipe_id FROM recipe_photos WHERE recipe_id = 1'), null);
});

test('editing rejects contradictory remove_photo combined with an uploaded file and checks early CSRF headers', async () => {
  const alice = await site.client(1);
  const bob = await site.client(2);
  assert.equal((await alice.request('/recipes/1/edit', photoForm(alice))).status, 303);
  const originalBytes = Buffer.from(await (await alice.request('/recipes/1/photo')).arrayBuffer());

  const contradictory = await alice.request('/recipes/1/edit', photoForm(alice, { remove_photo: '1' }));
  assert.equal(contradictory.status, 400);
  const html = await contradictory.text();
  assert.match(html, /not both/i);
  assert.deepEqual(Buffer.from(await (await alice.request('/recipes/1/photo')).arrayBuffer()), originalBytes);

  const badHeaderCsrf = await alice.request('/recipes/1/edit', photoForm(alice), { 'x-csrf-token': bob.token });
  assert.equal(badHeaderCsrf.status, 403);

  const tooManyFields = photoForm(alice, { buffer: null });
  for (let i = 0; i < 190; i++) tooManyFields.append('extra_field', 'val');
  const overflow = await alice.request('/recipes/1/edit', tooManyFields);
  assert.equal(overflow.status, 400);
  const overflowHtml = await overflow.text();
  assert.doesNotMatch(overflowHtml, /Choose a valid JPG, PNG, or WebP photo/);
  assert.match(overflowHtml, /exceed the allowed size or count/);
});
