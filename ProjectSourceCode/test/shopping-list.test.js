const { after, before, beforeEach, test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createDatabase } = require('./helpers/database');
const { createSite } = require('./helpers/site');

const list = '/my-recipes/shopping-list';
let db, site;
before(async () => { db = await createDatabase(); site = await createSite(db); });
after(async () => { await site?.close(); await db?.engine.close(); });
beforeEach(async () => {
  await db.engine.exec(`TRUNCATE users, recipes, ingredients RESTART IDENTITY CASCADE;
    INSERT INTO users (username, password_hash, is_private) VALUES
      ('viewer', 'hash', FALSE), ('cook', 'hash', TRUE), ('pending', 'hash', FALSE);
    INSERT INTO recipes (title, directions, user_id, servings) VALUES ('Private rice', 'Cook.', 2, 2);
    INSERT INTO ingredients (name) VALUES ('Rice'), ('Lemon'), ('Salt to taste');
    INSERT INTO recipe_ingredients (recipe_id, ingredient_id, quantity, unit, notes) VALUES
      (1, 1, 1, 'cup', NULL), (1, 2, 1.25, 'g', 'zest'), (1, 3, NULL, NULL, 'fine sea salt');
    INSERT INTO follows (follower_id, following_id) VALUES (1, 2);
    INSERT INTO follow_requests (requester_id, recipient_id) VALUES (3, 2);`);
});

const submit = (client, path, data) => client.request(path, { _csrf: client.token, ...data });
const fromRecipe = (client, fields) => submit(client, '/recipes/1/shopping-list', { requestId: randomUUID(), ...fields });
const add = (client, fields) => submit(client, list, { requestId: randomUUID(), ...fields });
const items = () => db.any(`SELECT item_id, name, TRIM_SCALE(quantity)::text AS quantity, unit, notes, bought
  FROM shopping_list_items ORDER BY item_id`);

test('Pantry adds only missing ingredients and refuses access after a private follow is revoked', async () => {
  const user = await site.client(1);
  const page = await (await user.request('/recipes/pantry?have=rice')).text();
  assert.match(page, /Add missing ingredients for Private rice to shopping list/);
  const requestId = page.match(/name="requestId" value="([a-f0-9-]+)"/)?.[1];
  assert.ok(requestId);
  const payload = { source: 'pantry', requestId, have: ' RICE ' };
  const addMissing = () => submit(user, '/recipes/1/shopping-list', payload);
  const responses = await Promise.all([addMissing(), addMissing()]);
  assert.ok(responses.every(response => response.status === 303));
  assert.deepEqual((await items()).map(({ name, quantity, notes }) => [name, quantity, notes]),
    [['Lemon', '1.25', 'zest'], ['Salt to taste', null, 'fine sea salt']]);
  await db.none('DELETE FROM follows WHERE follower_id = 1 AND following_id = 2');
  assert.equal((await addMissing()).status, 404);
  assert.equal((await fromRecipe(user, { source: 'pantry', have: 'rice' })).status, 404);
});

test('Cook mode quantities survive sign-in and merge only with equivalent units and notes', async () => {
  const user = await site.client(1);
  const cook = await (await user.request('/recipes/1/cook?servings=4')).text();
  assert.match(cook, /name="servings" value="4"/);
  assert.equal((await fromRecipe(user, { source: 'cook', servings: '4' })).status, 303);
  assert.equal((await add(user, { name: 'lemon', quantity: '0.5', unit: 'grams', notes: 'zest' })).status, 303);
  assert.equal((await add(user, { name: 'Lemon', quantity: '1', unit: 'cup', notes: 'zest' })).status, 303);
  assert.equal((await add(user, { name: 'LEMON', quantity: '1', unit: 'g', notes: 'juice' })).status, 303);
  assert.equal((await add(user, { name: 'lemon', unit: 'g', notes: 'zest' })).status, 303);
  assert.deepEqual((await items()).map(({ name, quantity, unit, notes }) => [name, quantity, unit, notes]), [
    ['Lemon', '3', 'g', 'zest'], ['Rice', '2', 'cup', null], ['Salt to taste', null, null, 'fine sea salt'],
    ['Lemon', '1', 'cup', 'zest'], ['LEMON', '1', 'g', 'juice'], ['lemon', null, 'g', 'zest'],
  ]);
  const sameAccount = await site.client(1);
  const opened = await sameAccount.request(list);
  assert.equal(opened.headers.get('cache-control'), 'private, no-store');
  assert.match(await opened.text(), /3 g Lemon[\s\S]*fine sea salt/);
  assert.equal((await fromRecipe(user, { source: 'cook', servings: '-1' })).status, 400);
});

test('a shopping list is private and owners can edit, mark bought, undo and remove', async () => {
  const guest = await site.client();
  const owner = await site.client(1);
  const outsider = await site.client(2);
  assert.equal((await guest.request(list)).headers.get('location'), '/login');
  assert.equal((await owner.request(list, { name: 'Olives', requestId: randomUUID() })).status, 403);
  assert.equal((await add(owner, { name: 'Olives', quantity: 'two' })).status, 400);
  assert.equal((await add(owner, { name: 'Olives', quantity: '2' })).status, 303);
  const [first] = await items();
  assert.doesNotMatch(await (await outsider.request(list)).text(), /Olives/);
  for (const action of ['edit', 'check', 'remove']) {
    assert.equal((await submit(outsider, `${list}/${first.item_id}/${action}`, { name: 'Changed', bought: '1' })).status, 404);
  }
  assert.equal((await submit(owner, `${list}/${first.item_id}/edit`, { name: 'Olives', quantity: '3' })).status, 303);
  const [edited] = await items();
  assert.equal(edited.quantity, '3');
  assert.equal((await submit(owner, `${list}/${edited.item_id}/check`, { bought: '1' })).status, 303);
  assert.equal((await add(owner, { name: 'Olives', quantity: '2' })).status, 303);
  assert.deepEqual((await items()).map(row => [row.quantity, row.bought]), [['3', true], ['2', false]]);
  const [bought] = await items();
  assert.equal((await submit(owner, `${list}/${bought.item_id}/check`, { bought: '0' })).status, 303);
  const [needed] = await items();
  assert.equal(needed.quantity, '5');
  assert.equal((await submit(owner, `${list}/${needed.item_id}/remove`, {})).status, 303);
  assert.deepEqual(await items(), []);
});
