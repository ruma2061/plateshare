const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { createDatabase } = require('./helpers/database');
const { createSite } = require('./helpers/site');
const { applyChange } = require('../src/planner/store');

let db, site, alice, bob;
const date = '2028-02-28';
const schedule = { action: 'schedule', date, slot: 'lunch', recipe: 1, servings: 3 };
const copy = { action: 'copy-week', source: date, date: '2028-03-12' };
const post = (client, form) => client.request('/planner', { _csrf: client.token, ...form });
const rows = () => db.any('SELECT user_id, meal_date::text AS date, slot, recipe_id, servings FROM planned_meals ORDER BY user_id, meal_date, slot');

before(async () => {
  db = await createDatabase();
  site = await createSite(db);
});
after(async () => { await site?.close(); await db?.engine.close(); });
beforeEach(async () => {
  await db.engine.exec(`TRUNCATE users, recipes RESTART IDENTITY CASCADE;
    INSERT INTO users (username, password_hash) VALUES ('alice','hash'), ('bob','hash');
    INSERT INTO recipes (user_id,title,directions) VALUES (1,'Carrot soup','Simmer'), (2,'Lemon rice','Cook');`);
  alice = await site.client(1);
  bob = await site.client(2);
});

async function review(client, form) {
  const response = await post(client, form);
  assert.equal(response.status, 409);
  const html = await response.text();
  const confirmation = html.match(/name="confirmation" value="([a-f0-9]+)"/)[1];
  return { html, confirmation };
}

test('calendar views have blank date tiles, aligned months, a view dropdown and period buttons', async () => {
  assert.match(await (await alice.request('/profile/alice')).text(), /href="\/planner"/);
  assert.match(await (await alice.request('/recipes/2')).text(), /href="\/recipes\/2\/schedule"/);
  for (const [view, length, prev, next] of [
    ['', 7, '2028-02-14', '2028-02-28'],
    ['day', 1, '2028-02-26', '2028-02-28'],
    ['month', 29, '2028-01-01', '2028-03-01'],
  ]) {
    const response = await alice.request('/planner?date=2028-02-27' + (view && '&view=' + view));
    const html = await response.text();
    assert.equal(response.status, 200);
    assert.match(html, /<details class="planner-view">/);
    assert.equal(html.split('class="planner-tile"').length - 1, length);
    assert.doesNotMatch(html, /class="planner-meals"/);
    assert.match(html, /<time datetime="2028-02-27">(?:<a[^>]*>)?27</);
    if (view === 'month') {
      assert.equal(html.split('class="planner-padding"').length - 1, 6);
      assert.match(html, /class="planner-column">Sunday</);
      assert.doesNotMatch(html, /<span>Sunday<\/span>/);
    } else {
      assert.match(html, /<span>Sunday<\/span>/);
    }
    assert.ok(html.includes('value="' + prev + '" >Previous</button>'));
    assert.ok(html.includes('value="' + next + '" >Next</button>'));
  }
});

test('scheduling persists across sessions, unique slots and collision review survive competing edits', async () => {
  assert.equal((await post(alice, schedule)).status, 303);
  const page = await (await (await site.client(1)).request('/planner?date=' + date)).text();
  assert.match(page, /Carrot soup/);
  assert.equal(page.split('class="planner-meals"').length - 1, 1);
  for (const slot of ['breakfast', 'lunch', 'dinner']) assert.ok(page.includes('class="planner-slot-label">' + slot));
  const dayPage = await (await alice.request('/planner?view=day&date=' + date)).text();
  assert.match(dayPage, /<summary>Manage meal<\/summary>/);
  assert.match(page, /3 servings/);
  await assert.rejects(db.none('INSERT INTO planned_meals (user_id,recipe_id,meal_date,slot,servings) VALUES (1,2,$1,$2,1)', [date, 'lunch']), { code: '23505' });
  const replace = { ...schedule, recipe: 2 };
  const original = await review(alice, replace);
  assert.match(original.html, /Replace <strong>Carrot soup<\/strong>.*with <strong>Lemon rice/);
  const competing = { ...schedule, servings: 7 };
  const change = await review(alice, competing);
  assert.equal((await post(alice, { ...competing, confirmation: change.confirmation })).status, 303);
  const updated = await review(alice, { ...replace, confirmation: original.confirmation });
  assert.equal((await rows())[0].servings, 7);
  assert.equal((await post(alice, { ...replace, confirmation: updated.confirmation })).status, 303);
  assert.equal((await rows())[0].recipe_id, 2);
});

test('duplicate and move require review, preserve servings, and removal preserves recipes', async () => {
  await post(alice, schedule);
  for (const [action, slot] of [['duplicate', 'dinner'], ['move', 'breakfast']]) {
    await post(alice, { ...schedule, recipe: 2, slot });
    const form = { action, meal: 1, slot, date };
    const before = await rows();
    const { confirmation } = await review(alice, form);
    assert.deepEqual(await rows(), before);
    assert.equal((await post(alice, { ...form, confirmation })).status, 303);
    const meals = await rows();
    assert.ok(meals.some(m => m.slot === slot && m.servings === 3 && m.recipe_id === 1));
    assert.equal(meals.some(m => m.slot === 'lunch'), action === 'duplicate');
  }
  assert.equal((await post(alice, { action: 'remove', meal: 1 })).status, 303);
  assert.deepEqual((await rows()).map(m => m.slot), ['dinner']);
  assert.equal((await alice.request('/recipes/1')).status, 200);
});

test('week copy reviews all changes before writing, preserves weekdays, unrelated slots and other users', async () => {
  for (const [day, slot, recipe, servings] of [[date,'lunch',1,3], ['2028-03-05','dinner',2,5],
    ['2028-03-06','lunch',2,1], ['2028-03-06','breakfast',2,2]]) {
    await post(alice, { ...schedule, date: day, slot, recipe, servings });
  }
  await post(bob, { ...schedule, date: '2028-03-12', slot: 'dinner' });
  await post(bob, { ...schedule, slot: 'breakfast' });
  const before = await rows();
  assert.equal((await post(alice, { ...copy, date: '2028-03-05' })).status, 400);
  const { confirmation } = await review(alice, copy);
  assert.deepEqual(await rows(), before);
  // Simulate a failure on the second insert, after the occupied slot was replaced.
  await db.none("ALTER TABLE planned_meals ADD CHECK (user_id <> 1 OR meal_date <> DATE '2028-03-12')");
  await assert.rejects(applyChange(db, 1, { ...copy, confirmation }), { code: '23514' });
  assert.deepEqual(await rows(), before);
  await db.none('ALTER TABLE planned_meals DROP CONSTRAINT planned_meals_check');
  assert.equal((await post(alice, { ...copy, confirmation, user_id: 2 })).status, 303);
  const after = await rows();
  assert.deepEqual(after.filter(m => m.user_id === 2 || m.date < '2028-03-06'),
    before.filter(m => m.user_id === 2 || m.date < '2028-03-06'));
  assert.deepEqual(after.filter(m => m.user_id === 1 && m.date >= '2028-03-06').map(m => [m.date,m.slot,m.recipe_id,m.servings]),
    [['2028-03-06','breakfast',2,2], ['2028-03-06','lunch',1,3], ['2028-03-12','dinner',2,5]]);
});

test('session ownership, recipe visibility, authentication, validation and CSRF', async () => {
  const guest = await site.client();
  assert.equal((await guest.request('/planner')).headers.get('location'), '/login');
  assert.equal((await post(guest, schedule)).headers.get('location'), '/login');
  assert.equal((await post(alice, { ...schedule, _csrf: bob.token })).status, 403);
  for (const values of [{ servings: 0 }, { slot: 'snack' }, { date: '2028-02-30' }]) {
    assert.equal((await post(alice, { ...schedule, ...values })).status, 400);
  }
  await post(alice, { ...schedule, recipe: 2, user_id: 2 });
  assert.doesNotMatch(await (await bob.request('/planner?user_id=1&date=' + date)).text(), /Lemon rice/);
  for (const action of ['move', 'duplicate', 'remove']) {
    assert.equal((await post(bob, { action, meal: 1, user_id: 1, date, slot: 'dinner' })).status, 404);
  }
  assert.equal((await post(bob, { ...copy, user_id: 1 })).status, 400);
  assert.equal((await post(bob, schedule)).status, 303);
  await db.none('UPDATE users SET is_private=true WHERE user_id=2');
  assert.equal((await post(alice, { ...schedule, recipe: 2 })).status, 404);
  const page = await (await alice.request('/planner?date=' + date)).text();
  assert.match(page, /Unavailable recipe/);
  assert.doesNotMatch(page, /Lemon rice/);
  assert.equal((await post(alice, copy)).status, 404);
  assert.equal((await post(alice, { action: 'remove', meal: 1 })).status, 303);
  assert.deepEqual((await rows()).map(m => m.user_id), [2]);
});

test('adding from a slot carries the destination through search into the private recipe calendar', async () => {
  await post(alice, schedule);
  const search = await (await alice.request('/recipes?q=Lemon&date=' + date + '&slot=lunch')).text();
  assert.ok(search.includes('name="date" value="' + date + '"'));
  assert.match(search, /href="\/recipes\/2\?date(?:=|&#x3D;)2028-02-28&amp;slot(?:=|&#x3D;)lunch"/);
  const detail = await (await alice.request('/recipes/2?date=' + date + '&slot=lunch')).text();
  assert.match(detail, /href="\/recipes\/2\/schedule\?date(?:=|&#x3D;)2028-02-28&amp;slot(?:=|&#x3D;)lunch"/);
  const path = '/recipes/2/schedule?date=' + date + '&slot=lunch&fragment=1';
  const picker = await (await alice.request(path)).text();
  assert.doesNotMatch(picker, /<!DOCTYPE/i);
  assert.match(picker, /aria-current="date">28</);
  assert.match(picker, /name="slot" value="lunch" checked/);
  assert.match(picker, /Carrot soup/);
  assert.ok(picker.includes('name="_csrf" value="' + alice.token + '"'));
  assert.doesNotMatch(await (await bob.request(path)).text(), /Carrot soup/);
  await db.none('UPDATE users SET is_private = TRUE WHERE user_id = 2');
  assert.equal((await alice.request(path)).status, 404);
});

test('editing servings updates only the selected owned meal and persists on refresh', async () => {
  await post(alice, schedule);
  await post(alice, { ...schedule, slot: 'dinner' });
  const edit = { action: 'edit-servings', meal: 1, servings: 5 };
  assert.equal((await post(bob, { ...edit, user_id: 1 })).status, 404);
  for (const servings of [0, -1, 1.5, '2147483648']) {
    assert.equal((await post(alice, { ...edit, servings })).status, 400);
  }
  assert.equal((await post(alice, { ...edit, _csrf: '' })).status, 403);
  assert.equal((await post(alice, edit)).status, 303);
  assert.deepEqual((await rows()).map(m => [m.slot, m.servings]), [['dinner', 3], ['lunch', 5]]);
  const page = await (await alice.request('/planner?date=' + date)).text();
  assert.match(page, /data-slot="lunch" data-meal="1" data-servings="5"/);
});
