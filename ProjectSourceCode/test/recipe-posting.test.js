
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { createDatabase } = require('./helpers/database');
const { createSite } = require('./helpers/site');

let db, site;

before(async () => {
  db = await createDatabase();
  site = await createSite(db);
});

after(async () => {
  await site?.close();
  await db?.engine.close();
});

beforeEach(async () => {
  await db.engine.exec(`
    TRUNCATE users, recipes, ratings, saved_recipes, ingredients
    RESTART IDENTITY CASCADE;

    INSERT INTO users (username, password_hash)
    VALUES ('alice', 'hash'), ('bob', 'hash');

    INSERT INTO recipes (title, directions, recipe_type)
    VALUES ('Official rice', 'Boil rice.', 'official');
  `);
});

const recipe = {
  title: 'Basil Pasta',
  description: 'Quick homemade pasta',
  cuisine: 'Italian',
  ingredients: 'Pasta\nBasil\nOlive oil',
  directions: 'Boil pasta. Add basil and olive oil.',
  prep_time: '10',
  cook_time: '15',
  servings: '2'
};

const post = (client, changes = {}) =>
  client.request('/recipes/new', recipeBody({
    _csrf: client.token,
    ...recipe,
    ...changes
  }));

const recipeBody = fields => new URLSearchParams(Object.entries(fields).flatMap(([name, value]) =>
  [].concat(value).map(item => [name, item])));

const getNewId = response => {
  assert.equal(response.status, 303);
  const location = response.headers.get('location');
  assert.match(location, /^\/recipes\/\d+#rating$/);
  return Number(location.match(/\/recipes\/(\d+)/)[1]);
};

test('logged-in user can open posting form', async () => {
  const alice = await site.client(1);
  const response = await alice.request('/recipes/new');

  assert.equal(response.status, 200);
  const html = await response.text();

  assert.match(html, /Post a Recipe/);
  assert.match(html, /name="title"/);
  assert.match(html, /name="ingredients"/);
  assert.match(html, /name="directions"/);
  assert.match(html, /name="_csrf"/);
});

test('guests cannot create recipes', async () => {
  const guest = await site.client();

  const response = await guest.request('/recipes/new', recipe);

  assert.equal(response.status, 302);
  assert.equal(response.headers.get('location'), '/login');

  const result = await db.one(
    'SELECT COUNT(*)::int AS count FROM recipes'
  );
  assert.equal(result.count, 1);
});

test('recipe saves under the logged-in account', async () => {
  const alice = await site.client(1);

  const response = await post(alice, { user_id: '2' });
  const id = getNewId(response);

  const saved = await db.one(
    'SELECT * FROM recipes WHERE recipe_id = $1',
    [id]
  );

  assert.equal(saved.user_id, 1);
  assert.equal(saved.title, 'Basil Pasta');
  assert.equal(saved.cuisine, 'Italian');
  assert.equal(saved.recipe_type, 'user');

  const ingredients = await db.any(`
    SELECT i.name
    FROM recipe_ingredients ri
    JOIN ingredients i ON ri.ingredient_id = i.ingredient_id
    WHERE ri.recipe_id = $1
    ORDER BY i.name
  `, [id]);

  assert.deepEqual(
    ingredients.map(i => i.name),
    ['Basil', 'Olive oil', 'Pasta']
  );
});

test('missing required fields are rejected', async () => {
  const alice = await site.client(1);

  for (const field of ['title', 'ingredients', 'directions']) {
    const response = await post(alice, { [field]: '' });

    assert.equal(response.status, 400);
    assert.match(
      await response.text(),
      /Enter a recipe title|required/i
    );
  }

  const result = await db.one(
    'SELECT COUNT(*)::int AS count FROM recipes'
  );
  assert.equal(result.count, 1);
});

test('posting requires a valid CSRF token', async () => {
  const alice = await site.client(1);
  const bob = await site.client(2);

  for (const token of ['', bob.token]) {
    const response = await post(alice, { _csrf: token });
    assert.equal(response.status, 403);
  }

  const count = await db.one(
    'SELECT COUNT(*)::int AS count FROM recipes'
  );
  assert.equal(count.count, 1);
});

test('public recipe appears in Discover by username', async () => {
  const alice = await site.client(1);
  const bob = await site.client(2);

  const id = getNewId(await post(alice));

  const discover = await (
    await bob.request('/recipes?q=Basil')
  ).text();

  assert.match(discover, /Basil Pasta/);
  assert.match(discover, /By\s*<a[^>]*>alice<\/a>/);

  assert.equal((await bob.request(`/recipes/${id}`)).status, 200);

  const profile = await (
    await bob.request('/profile/alice')
  ).text();

  assert.match(profile, /Basil Pasta/);
});

test('private recipes appear in Discover only for approved followers', async () => {  await db.none(
    'UPDATE users SET is_private = TRUE WHERE user_id = 1'
  );

  const alice = await site.client(1);
  const bob = await site.client(2);

  const id = getNewId(await post(alice));

  const discover = await (
    await bob.request('/recipes')
  ).text();

  assert.doesNotMatch(discover, /Basil Pasta/);
  assert.equal((await bob.request(`/recipes/${id}`)).status, 404);
  assert.equal((await alice.request(`/recipes/${id}`)).status, 200);

  await db.none(
    'INSERT INTO follows (follower_id, following_id) VALUES (2, 1)'
  );

  assert.equal((await bob.request(`/recipes/${id}`)).status, 200);

  const discoverAfterFollow = await (
    await bob.request('/recipes')
  ).text();

  assert.match(discoverAfterFollow, /Basil Pasta/);
});

test('author can rate their own recipe', async () => {
  const alice = await site.client(1);
  const id = getNewId(await post(alice));

  const response = await alice.request(`/recipes/${id}/rate`, {
    _csrf: alice.token,
    sentiment: 'like'
  });

  assert.equal(response.status, 303);
  assert.equal(
    response.headers.get('location'),
    `/recipes/${id}#rating`
  );

  const rating = await db.one(`
    SELECT user_id, sentiment, score::float AS score
    FROM ratings
    WHERE recipe_id = $1
  `, [id]);

  assert.equal(rating.user_id, 1);
  assert.equal(rating.sentiment, 'like');
  assert.equal(rating.score, 8.5);

  const profile = await (
    await alice.request('/profile/alice?view=rated')
  ).text();

  assert.match(profile, /Basil Pasta/);
});

test('rating uses existing comparison questions', async () => {
  const alice = await site.client(1);

  await alice.request('/recipes/1/rate', {
    _csrf: alice.token,
    sentiment: 'like'
  });

  const id = getNewId(await post(alice));

  const start = await alice.request(`/recipes/${id}/rate`, {
    _csrf: alice.token,
    sentiment: 'like'
  });

  assert.equal(start.status, 303);
  const location = start.headers.get('location');
  assert.match(location, new RegExp(`^/recipes/${id}/rate\\?comparison=`));

  const page = await (
    await alice.request(location)
  ).text();

  assert.match(page, /Which was better/);
  assert.match(page, /Official rice/);
  assert.match(page, /Basil Pasta/);

  const action = page.match(/action="([^"]+\/rate\/answer[^"]*)"/)[1];
  const done = await alice.request(action, {
    _csrf: alice.token,
    answer: 'better',
    step: page.match(/name="step" value="([^"]+)"/)[1],
  });

  assert.equal(done.status, 303);

  const saved = await db.one(`
    SELECT score::float AS score FROM ratings
    WHERE recipe_id = $1 AND user_id = 1
  `, [id]);

  assert.equal(saved.score, 9.3);
});

test('posting accepts structured ingredients alongside the original text format', async () => {
  const alice = await site.client(1);
  const id = getNewId(await post(alice, {
    ingredients: '1 pinch pepper\n1 pinch pepper',
    'ingredient_name[]': ['Pasta', 'Basil', ''],
    'ingredient_quantity[]': ['125.5', '', ''],
    'ingredient_unit[]': ['g', '', ''],
    'ingredient_notes[]': ['dry', 'torn', ''],
  }));

  const rows = await db.any(`SELECT name, quantity::float, unit, notes
    FROM recipe_ingredients JOIN ingredients USING (ingredient_id)
    WHERE recipe_id = $1 ORDER BY name`, [id]);
  assert.deepEqual(rows, [
    { name: '1 pinch pepper', quantity: null, unit: null, notes: null },
    { name: 'Basil', quantity: null, unit: null, notes: 'torn' },
    { name: 'Pasta', quantity: 125.5, unit: 'g', notes: 'dry' },
  ]);
  const cook = await (await alice.request(`/recipes/${id}/cook`)).text();
  assert.match(cook, /125\.5 g Pasta — dry[\s\S]*Basil — torn[\s\S]*1 pinch pepper/);
});

test('authors can edit the stored recipe in place', async () => {
  const alice = await site.client(1);
  const id = getNewId(await post(alice, {
    ingredients: '1 pinch pepper\nBasil',
    description: 'The original from https://example.com/pasta',
  }));
  await db.none('UPDATE recipes SET calories = 250 WHERE recipe_id = $1', [id]);
  await db.none('INSERT INTO ratings (user_id, recipe_id, rating) VALUES (2, $1, 5)', [id]);
  await db.none('INSERT INTO saved_recipes (user_id, recipe_id) VALUES (2, $1)', [id]);
  await db.none("INSERT INTO recipe_comments (user_id, recipe_id, body) VALUES (2, $1, 'Delicious')", [id]);

  const detail = await (await alice.request(`/recipes/${id}`)).text();
  assert.match(detail, new RegExp(`href="/recipes/${id}/edit"`));
  const edit = await alice.request(`/recipes/${id}/edit`);
  assert.equal(edit.status, 200);
  const form = await edit.text();
  assert.match(form, /value="1 pinch pepper"/);
  assert.match(form, /The original from https:\/\/example\.com\/pasta/);
  assert.match(form, /name="image_url"[^>]*value=""/);

  const response = await alice.request(`/recipes/${id}/edit`, recipeBody({
    _csrf: alice.token,
    ...recipe,
    title: 'Pesto Pasta',
    ingredients: '1 pinch pepper',
    'ingredient_name[]': ['Pasta'],
    'ingredient_quantity[]': ['300'],
    'ingredient_unit[]': ['g'],
    'ingredient_notes[]': ['fresh'],
    user_id: '2',
  }));
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('location'), `/recipes/${id}`);
  assert.deepEqual(await db.one(`SELECT user_id, title, recipe_type, calories::float, image_url,
      (SELECT count(*)::int FROM ratings WHERE recipe_id = $1) AS ratings,
      (SELECT count(*)::int FROM saved_recipes WHERE recipe_id = $1) AS saves,
      (SELECT count(*)::int FROM recipe_comments WHERE recipe_id = $1) AS comments
    FROM recipes WHERE recipe_id = $1`, [id]), {
    user_id: 1, title: 'Pesto Pasta', recipe_type: 'user', calories: 250, image_url: null,
    ratings: 1, saves: 1, comments: 1,
  });
  assert.deepEqual(await db.any(`SELECT name, quantity::float, unit, notes
    FROM recipe_ingredients JOIN ingredients USING (ingredient_id)
    WHERE recipe_id = $1 ORDER BY name`, [id]), [
    { name: '1 pinch pepper', quantity: null, unit: null, notes: null },
    { name: 'Pasta', quantity: 300, unit: 'g', notes: 'fresh' },
  ]);
  const editAfterSave = await (await alice.request(`/recipes/${id}/edit`)).text();
  assert.match(editAfterSave, /value="Pasta"[\s\S]*value="1 pinch pepper"/);
});

test('invalid edits retain submitted ingredient rows and leave the recipe intact', async () => {
  const alice = await site.client(1);
  const id = getNewId(await post(alice));
  const response = await alice.request(`/recipes/${id}/edit`, recipeBody({
    _csrf: alice.token,
    ...recipe,
    title: 'Changed title',
    'ingredient_name[]': ['Pasta', '', 'Basil'],
    'ingredient_quantity[]': ['1.234', '', ''],
    'ingredient_unit[]': ['kg', '', ''],
    'ingredient_notes[]': ['dry', '', 'finely chopped'],
  }));
  assert.equal(response.status, 400);
  const html = await response.text();
  assert.match(html, /value="Changed title"/);
  assert.match(html, /value="1.234"/);
  assert.match(html, />finely chopped<\/textarea>/);
  assert.deepEqual(await db.one(`SELECT title,
    (SELECT count(*)::int FROM recipe_ingredients WHERE recipe_id = $1) AS ingredients
    FROM recipes WHERE recipe_id = $1`, [id]), { title: recipe.title, ingredients: 3 });
});

test('only the author can open or submit the recipe edit form', async () => {
  const alice = await site.client(1);
  const bob = await site.client(2);
  const guest = await site.client();
  const id = getNewId(await post(alice));
  const path = `/recipes/${id}/edit`;
  assert.equal((await guest.request(path)).headers.get('location'), '/login');
  assert.equal((await bob.request('/recipes/1/edit')).status, 403);
  assert.equal((await bob.request(path)).status, 403);
  assert.doesNotMatch(await (await bob.request(`/recipes/${id}`)).text(), new RegExp(`href="${path}"`));
  assert.equal((await bob.request(path, { ...recipe, _csrf: bob.token })).status, 403);
  assert.equal((await alice.request(path, { ...recipe, _csrf: bob.token })).status, 403);
  await db.none('UPDATE users SET is_private = TRUE WHERE user_id = 1');
  assert.equal((await bob.request(path)).status, 404);
  assert.equal((await bob.request(path, { ...recipe, _csrf: bob.token })).status, 404);
});

test('Cook mode scales quantities, preserves notes and plain text, and keeps checked items', async () => {
  const alice = await site.client(1);
  const id = getNewId(await post(alice, {
    ingredients: '1 pinch pepper',
    'ingredient_name[]': ['Pasta', 'Basil'],
    'ingredient_quantity[]': ['125.5', ''],
    'ingredient_unit[]': ['g', ''],
    'ingredient_notes[]': ['dry', 'torn'],
  }));
  const detail = await (await alice.request(`/recipes/${id}`)).text();
  assert.match(detail, new RegExp(`href="/recipes/${id}/cook"`));
  const original = await (await alice.request(`/recipes/${id}/cook`)).text();
  assert.match(original, /125\.5 g Pasta/);
  const [pepper, basil, pasta] = await db.any(`SELECT ingredient_id FROM recipe_ingredients
    JOIN ingredients USING (ingredient_id) WHERE recipe_id = $1 ORDER BY name`, [id]);
  const scaled = await alice.request(`/recipes/${id}/cook?servings=5&checked=${pepper.ingredient_id}&checked=${pasta.ingredient_id}`);
  assert.equal(scaled.status, 200);
  const html = await scaled.text();
  assert.match(html, /313\.75 g Pasta\s*— dry/);
  assert.match(html, /Basil\s*— torn/);
  assert.match(html, /1 pinch pepper/);
  assert.match(html, new RegExp(`value="${pepper.ingredient_id}" checked`));
  assert.doesNotMatch(html, new RegExp(`value="${basil.ingredient_id}" checked`));
  assert.match(html, new RegExp(`value="${pasta.ingredient_id}" checked`));
  assert.match(html, /href="#cook-ingredients"/);
  assert.match(html, /href="#cook-directions"/);
  assert.match(html, /Boil pasta\. Add basil and olive oil\./);

  const invalid = await alice.request(`/recipes/${id}/cook?servings=0`);
  assert.equal(invalid.status, 400);
  assert.match(await invalid.text(), /125\.5 g Pasta/);
});

test('Cook mode enforces recipe visibility and tolerates an unknown original serving count', async () => {
  const alice = await site.client(1);
  const bob = await site.client(2);
  const guest = await site.client();
  const id = getNewId(await post(alice, { servings: '' }));
  const path = `/recipes/${id}/cook?servings=5`;
  assert.equal((await guest.request(path)).headers.get('location'), '/login');

  await db.none('UPDATE users SET is_private = TRUE WHERE user_id = 1');
  await db.none('INSERT INTO follow_requests (requester_id, recipient_id) VALUES (2, 1)');
  assert.equal((await bob.request(path)).status, 404);
  await db.none('INSERT INTO follows (follower_id, following_id) VALUES (2, 1)');
  const response = await bob.request(path);
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.doesNotMatch(html, /name="servings"/);
  assert.match(html, /type="checkbox"/);
});

test('ingredients deduplicate case-insensitively, ignore trailing blank rows, and validate decimals cleanly', async () => {
  const alice = await site.client(1);

  const duplicateStructured = await alice.request('/recipes/new', recipeBody({
    _csrf: alice.token,
    ...recipe,
    ingredients: '',
    'ingredient_name[]': ['Salt', 'salt'],
    'ingredient_quantity[]': ['1', '2'],
    'ingredient_unit[]': ['tsp', 'tsp'],
    'ingredient_notes[]': ['', ''],
  }));
  assert.equal(duplicateStructured.status, 400);
  assert.match(await duplicateStructured.text(), /Combine rows with the same ingredient name/);

  const leadingDot = await alice.request('/recipes/new', recipeBody({
    _csrf: alice.token,
    ...recipe,
    ingredients: '',
    'ingredient_name[]': ['Salt'],
    'ingredient_quantity[]': ['.5'],
    'ingredient_unit[]': ['tsp'],
    'ingredient_notes[]': [''],
  }));
  assert.equal(leadingDot.status, 400);
  assert.match(await leadingDot.text(), /numbers from 0 to 99999999\.99/);

  const crossSourceId = getNewId(await alice.request('/recipes/new', recipeBody({
    _csrf: alice.token,
    ...recipe,
    ingredients: 'pasta\nGarlic\ngarlic',
    'ingredient_name[]': ['Pasta', ''],
    'ingredient_quantity[]': ['0.5', ''],
    'ingredient_unit[]': ['kg', ''],
    'ingredient_notes[]': ['dry', ''],
  })));
  const savedRows = await db.any(`SELECT i.name, ri.quantity::float AS quantity, ri.unit, ri.notes
    FROM recipe_ingredients ri JOIN ingredients i USING (ingredient_id)
    WHERE ri.recipe_id = $1 ORDER BY ri.position`, [crossSourceId]);
  assert.deepEqual(savedRows, [
    { name: 'Pasta', quantity: 0.5, unit: 'kg', notes: 'dry' },
    { name: 'Garlic', quantity: null, unit: null, notes: null },
  ]);

  const fortyNames = Array.from({ length: 40 }, (_, i) => `Item ${i + 1}`);
  const fortyBlanks = Array(3).fill('');
  const maxAllowedId = getNewId(await alice.request('/recipes/new', recipeBody({
    _csrf: alice.token,
    ...recipe,
    ingredients: '',
    'ingredient_name[]': [...fortyNames, ...fortyBlanks],
    'ingredient_quantity[]': Array(43).fill(''),
    'ingredient_unit[]': Array(43).fill(''),
    'ingredient_notes[]': Array(43).fill(''),
  })));
  assert.equal((await db.one('SELECT COUNT(*)::int AS count FROM recipe_ingredients WHERE recipe_id = $1', [maxAllowedId])).count, 40);

  const fortyOne = await alice.request('/recipes/new', recipeBody({
    _csrf: alice.token,
    ...recipe,
    ingredients: '',
    'ingredient_name[]': [...fortyNames, 'Item 41'],
    'ingredient_quantity[]': Array(41).fill(''),
    'ingredient_unit[]': Array(41).fill(''),
    'ingredient_notes[]': Array(41).fill(''),
  }));
  assert.equal(fortyOne.status, 400);
  assert.match(await fortyOne.text(), /Enter up to 40 ingredients/);
});

test('edit form prefills safe external HTTPS image URLs and rejects unsafe URLs', async () => {
  const alice = await site.client(1);
  for (const unsafeUrl of ['http://example.com/a.jpg', 'https://localhost/a.jpg', 'https://127.0.0.1/a.jpg']) {
    const bad = await post(alice, { image_url: unsafeUrl });
    assert.equal(bad.status, 400);
    assert.match(await bad.text(), /public HTTPS URL/);
  }
  const id = getNewId(await post(alice, { image_url: 'https://example.com/pasta.jpg' }));
  const editHtml = await (await alice.request(`/recipes/${id}/edit`)).text();
  assert.match(editHtml, /name="image_url"[^>]*value="https:\/\/example\.com\/pasta\.jpg"/);
});

test('author can delete their own recipe with CSRF while non-owners and official recipes are forbidden', async () => {
  const alice = await site.client(1);
  const bob = await site.client(2);
  const id = getNewId(await post(alice, { servings: '4', image_url: 'https://example.com/basil-pasta.jpg' }));

  await db.none('INSERT INTO saved_recipes (user_id, recipe_id) VALUES (2, $1)', [id]);
  await db.none('INSERT INTO recipe_comments (recipe_id, user_id, body) VALUES ($1, 2, $2)', [id, 'Great!']);

  // Cook mode exposes quick serving presets and photo
  const cookHtml = await (await alice.request(`/recipes/${id}/cook`)).text();
  assert.match(cookHtml, /½× \(2\)/);
  assert.match(cookHtml, /2× \(8\)/);
  assert.match(cookHtml, /data-recipe-photo/);

  // Non-owner and missing CSRF are rejected
  assert.equal((await bob.request(`/recipes/${id}/delete`, { _csrf: bob.token })).status, 403);
  assert.equal((await alice.request(`/recipes/${id}/delete`, { _csrf: '' })).status, 403);
  assert.equal((await alice.request('/recipes/1/delete', { _csrf: alice.token })).status, 403);

  // Author deletion succeeds and cascades related rows
  const deleted = await alice.request(`/recipes/${id}/delete`, { _csrf: alice.token });
  assert.equal(deleted.status, 303);
  assert.equal(deleted.headers.get('location'), '/profile/alice');
  assert.equal(await db.oneOrNone('SELECT recipe_id FROM recipes WHERE recipe_id = $1', [id]), null);
  assert.equal((await db.one('SELECT COUNT(*)::int AS c FROM recipe_comments WHERE recipe_id = $1', [id])).c, 0);
  assert.equal((await db.one('SELECT COUNT(*)::int AS c FROM saved_recipes WHERE recipe_id = $1', [id])).c, 0);
});
