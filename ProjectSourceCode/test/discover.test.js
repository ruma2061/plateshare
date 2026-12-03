const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { createDatabase } = require('./helpers/database');
const { createSite } = require('./helpers/site');

let db, site;
before(async () => { db = await createDatabase(); site = await createSite(db); });
after(async () => { await site?.close(); await db?.engine.close(); });
beforeEach(async () => {
  await db.engine.exec(`
    TRUNCATE users, recipes RESTART IDENTITY CASCADE;
    INSERT INTO users (username, password_hash, is_private) VALUES
      ('viewer', 'hash', false), ('publiccook', 'hash', false), ('privatecook', 'hash', true),
      ('approvedcook', 'hash', true);
    INSERT INTO recipes (user_id, title, directions, servings) VALUES
      (1, 'Personal rice', 'Cook', 2), (2, 'Public rice', 'Cook', 4),
      (3, 'Hidden rice', 'Cook', 2), (4, 'Approved rice', 'Cook', 2);
    INSERT INTO follow_requests (requester_id, recipient_id) VALUES (1, 3);
    INSERT INTO follows (follower_id, following_id) VALUES (1, 4);
  `);
});

const readIds = html => [...html.matchAll(/data-feed-id="(\d+)"/g)].map(match => Number(match[1]));

test('Discover and Following apply the established privacy rules to each response', async () => {
  const guest = await site.client();
  assert.equal((await guest.request('/discover')).headers.get('location'), '/login');
  assert.equal((await guest.request('/discover?q=publiccook')).headers.get('location'), '/login');
  for (const path of ['/discover/feed', '/DISCOVER/FEED/']) {
    const res = await guest.request(path);
    assert.equal(res.status, 401);
    assert.ok((await res.json()).error);
  }
  const viewer = await site.client(1);
  for (const [url, expected] of [
    ['/discover', [4, 2, 1]], ['/discover?view=following', [4]],
    ['/discover/feed?view=following&before=8', [4]], ['/discover/feed?before=4', [2, 1]],
  ]) {
    const response = await viewer.request(url);
    assert.equal(response.status, 200, url);
    assert.match(response.headers.get('cache-control'), /private/);
    assert.match(response.headers.get('cache-control'), /no-store/);
    assert.deepEqual(readIds(await response.text()), expected, url);
  }
  await db.none('DELETE FROM follows WHERE follower_id = 1 AND following_id = 4');
  assert.deepEqual(readIds(await (await viewer.request('/discover/feed?before=5')).text()), [2, 1]);
});

test('Discover pages through one ranked order with no repeats, even when things change mid-scroll', async () => {
  await db.none(`INSERT INTO recipes (user_id, title, directions)
    SELECT 2, 'Recipe ' || n, 'Cook' FROM generate_series(1, 8) n`);
  const viewer = await site.client(1);
  const first = await (await viewer.request('/discover')).text();
  assert.match(first, /<!DOCTYPE html>/);
  const firstIds = readIds(first);
  assert.equal(firstIds.length, 6);
  const more = first.match(/href="\/discover\?seed(?:=|&#x3D;)([a-f0-9]{8})&(?:amp;)?page(?:=|&#x3D;)2"[^>]*>Load more recipes/);
  assert.ok(more, 'Load more keeps the same seed');
  const seed = more[1];

  // Saving something or a new post mid-scroll doesn't reshuffle the rest of this visit.
  await viewer.request(`/recipes/${firstIds[0]}/save`, { _csrf: viewer.token });
  await db.none("INSERT INTO recipes (user_id, title, directions) VALUES (2, 'Newest rice', 'Cook')");
  const second = await (await viewer.request(`/discover/feed?seed=${seed}&page=2`)).text();
  const secondIds = readIds(second);
  assert.deepEqual([...firstIds, ...secondIds].sort((a, b) => a - b), [1, 2, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  assert.doesNotMatch(second, /Load more recipes/);
  // Your own recipe goes to the end.
  assert.equal(secondIds.at(-1), 1);
  assert.deepEqual(readIds(await (await viewer.request(`/discover?seed=${seed}`)).text()), firstIds);
  assert.match(await (await viewer.request(`/discover?seed=${seed}&page=2`)).text(), /Back to the top/);

  // Old ?before= links still work, newest first.
  assert.deepEqual(readIds(await (await viewer.request('/discover?before=7')).text()), [6, 5, 4, 2, 1]);
  for (const query of ['before=0', 'before=2147483648', 'before=1&before=2', 'view=following&view=discover',
    'seed=nothex!!', 'seed=abc', 'page=0', 'page=1000', 'page=1&page=2', 'seed=a&seed=b']) {
    assert.equal((await viewer.request('/discover/feed?' + query)).status, 400, query);
  }
});

test('Discover ranks recipes like the ones you enjoy higher and says why', async () => {
  await db.engine.exec(`
    INSERT INTO recipes (user_id, title, directions) VALUES
      (2, 'Liked tart', 'Bake'), (2, 'Matching tart', 'Bake'), (2, 'Plain thing', 'Cook'), (2, 'Disliked stew', 'Cook'),
      (2, 'Stew cousin', 'Cook');
    INSERT INTO ingredients (name) VALUES ('rhubarb'), ('cardamom'), ('flour'), ('anchovy');
    INSERT INTO recipe_ingredients (recipe_id, ingredient_id) VALUES
      (5, 1), (5, 2), (5, 3), (6, 1), (6, 2), (6, 3), (7, 3), (8, 4), (9, 4), (2, 3), (1, 3), (4, 3);
    INSERT INTO ratings (recipe_id, user_id, rating, sentiment, score) VALUES
      (5, 1, 5, 'like', 9.0), (8, 1, 1, 'dislike', 1.0);`);
  const viewer = await site.client(1);
  // Whatever the shuffle, the look-alike of what you liked beats the rest, and anchovy stew sinks.
  for (let visit = 0; visit < 4; visit += 1) {
    const html = await (await viewer.request('/discover')).text();
    const ids = readIds(html);
    assert.equal(ids[0] === 6 || ids[0] === 4, true, `visit ${visit}: ${ids}`);
    assert.ok(ids.indexOf(6) < ids.indexOf(7), `visit ${visit}: ${ids}`);
    assert.ok(ids.indexOf(9) > ids.indexOf(7), `visit ${visit}: ${ids}`);
    assert.match(html, /Has (?:rhubarb and cardamom|cardamom and rhubarb), like recipes you’ve enjoyed/);
    assert.match(html, /From @approvedcook, who you follow/);
  }
});

test('the feed mixes up kinds of dishes instead of stacking one kind', () => {
  const { diversify } = require('../src/recipes/feed');
  const items = [
    { id: 1, category: 'Pasta', score: 5 }, { id: 2, category: 'Pasta', score: 4.9 },
    { id: 3, category: 'Pasta', score: 4.8 }, { id: 4, category: 'Soup', score: 4.5 },
  ];
  assert.deepEqual(diversify(items).map(item => item.id), [1, 4, 2, 3]);
});

test('the cook directory remains available through new and existing search links', async () => {
  const viewer = await site.client(1);
  for (const url of ['/discover?q=publiccook', '/discover/?q=publiccook', '/discover/cooks?q=publiccook']) {
    const response = await viewer.request(url);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /href="\/profile\/publiccook"/);
  }
});

test('searches ignore null characters without losing the rest of the query', async () => {
  const viewer = await site.client(1);
  const cooks = await viewer.request('/discover/cooks?q=public%00cook');
  assert.equal(cooks.status, 200);
  const directory = await cooks.text();
  assert.match(directory, /href="\/profile\/publiccook"/);
  assert.doesNotMatch(directory, /href="\/profile\/privatecook"/);

  const recipes = await viewer.request('/recipes?q=public%00+rice');
  assert.equal(recipes.status, 200);
  const catalog = await recipes.text();
  assert.match(catalog, /Public rice/);
  assert.doesNotMatch(catalog, /Approved rice/);
});

test('the cook directory finds public and private accounts by display name', async () => {
  await db.none(`UPDATE users SET display_name = CASE user_id
    WHEN 1 THEN 'Carmen Viewer' WHEN 2 THEN 'Carmen Rivera' WHEN 3 THEN 'Carmen Li' END
    WHERE user_id IN (1, 2, 3)`);
  const viewer = await site.client(1);
  const response = await viewer.request('/discover/cooks?q=%20carmEN%20');
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /href="\/profile\/publiccook"/);
  assert.match(html, /href="\/profile\/privatecook"/);
  assert.match(html, /Carmen Rivera/);
  assert.match(html, /@publiccook/);
  assert.match(html, /Carmen Li/);
  assert.doesNotMatch(html, /href="\/profile\/viewer"|Hidden rice/);
});

test('the cook directory provides continuation links with the search term intact', async () => {
  await db.none(`INSERT INTO users (username, password_hash)
    SELECT 'queue_cook' || LPAD(n::text, 2, '0'), 'hash' FROM generate_series(1, 22) n`);
  const viewer = await site.client(1);
  const first = await (await viewer.request('/discover/cooks?q=queue_cook')).text();
  assert.match(first, /href="\/profile\/queue_cook01"/);
  assert.doesNotMatch(first, /href="\/profile\/queue_cook22"/);
  const next = first.match(/<a\b[^>]*href="([^\"]+)"[^>]*rel="next"/);
  assert.ok(next, 'More matching cooks are reachable from the first page');
  const url = next[1].replaceAll('&#x3D;', '=').replaceAll('&amp;', '&');
  const second = await (await viewer.request(url)).text();
  assert.match(second, /href="\/profile\/queue_cook22"/);
  assert.doesNotMatch(second, /href="\/profile\/(?:queue_cook01|publiccook)"/);
});

test('an exact username stays visible ahead of partial matches and can be searched as a handle', async () => {
  await db.none(`INSERT INTO users (username, password_hash)
    SELECT 'aa_lookup_' || n, 'hash' FROM generate_series(1, 20) n
    UNION ALL SELECT 'lookup', 'hash'`);
  const viewer = await site.client(1);
  for (const url of ['/discover/cooks?q=lookup', '/discover?q=%40LOOKUP']) {
    const response = await viewer.request(url);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /href="\/profile\/lookup"/, url);
  }
});

test('saving from the feed supports HTML redirects and authenticated inline saves', async () => {
  const guest = await site.client();
  const unauthenticated = await guest.request('/recipes/4/save', {}, { Accept: 'application/json' });
  assert.equal(unauthenticated.status, 401);
  const viewer = await site.client(1);
  const returnTo = '/discover?view=following#feed-recipe-4';
  const saved = await viewer.request('/recipes/4/save', { _csrf: viewer.token, returnTo });
  assert.equal(saved.status, 303);
  assert.equal(saved.headers.get('location'), returnTo);
  assert.match(await (await viewer.request('/discover?view=following')).text(), /\/recipes\/4\/unsave/);
  const unauthorized = await viewer.request('/recipes/3/save', { _csrf: viewer.token, returnTo }, { Accept: 'application/json' });
  assert.equal(unauthorized.status, 404);
  const unsaved = await viewer.request('/recipes/4/unsave', { _csrf: viewer.token, returnTo }, { Accept: 'application/json' });
  assert.deepEqual(await unsaved.json(), { isSaved: false });
  assert.deepEqual(await db.any('SELECT * FROM saved_recipes'), []);
});

test('the Discover header has a text-only PlateShare wordmark', async () => {
  const viewer = await site.client(1);
  const html = await (await viewer.request('/discover')).text();
  assert.match(html, /class="site-brand" href="\/discover">PlateShare<\/a>/);
  assert.doesNotMatch(html, /brand-mark|brand-dot/);
});
