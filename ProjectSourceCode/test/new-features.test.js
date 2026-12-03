// Skill level tags, kitchen tools filter, YouTube import, notifications, ingredient swaps, and cooking streaks.
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { createDatabase } = require('./helpers/database');
const { createSite } = require('./helpers/site');
const { parseIngredientLine, youtubeVideo } = require('../src/recipes/import');
const { recipeFromVideo, parseRecipe } = require('../src/ai/videoRecipe');

let db, site;
// YouTube import fakes: what "Gemini" answers, plus a log of what it was asked to watch.
let fakeVideo = () => ({ found: false, title: '', ingredients: [], steps: [] });
let videoCalls = [];

before(async () => {
  db = await createDatabase();
  site = await createSite(db, {
    readVideoRecipe: async source => { videoCalls.push(source); return fakeVideo(source); },
  });
});
after(async () => { await site?.close(); await db?.engine.close(); });
beforeEach(async () => {
  videoCalls = [];
  fakeVideo = () => ({ found: false, title: '', ingredients: [], steps: [] });
  await db.engine.exec(`TRUNCATE users, recipes, ingredients RESTART IDENTITY CASCADE;
    INSERT INTO users (username, password_hash, display_name) VALUES ('alice', 'hash', 'Alice A'), ('bob', 'hash', NULL), ('cara', 'hash', NULL);
    INSERT INTO recipes (user_id, title, directions, skill_level) VALUES
      (1, 'Alice toast', 'Toast it.', 'beginner'),
      (2, 'Bob souffle', 'Whisk and bake in the oven.', 'advanced');
    INSERT INTO recipes (title, directions, recipe_type, skill_level) VALUES ('Official smoothie', 'Blend.', 'official', 'beginner');
    INSERT INTO recipe_tools (recipe_id, tool_id) SELECT 2, tool_id FROM kitchen_tools WHERE slug = 'oven';
    INSERT INTO recipe_tools (recipe_id, tool_id) SELECT 3, tool_id FROM kitchen_tools WHERE slug = 'blender';`);
});

const toolId = async slug => (await db.one('SELECT tool_id FROM kitchen_tools WHERE slug = $1', [slug])).tool_id;
const notifications = userId => db.any(
  'SELECT actor_id, kind, recipe_id, read_at FROM notifications WHERE user_id = $1 ORDER BY notification_id', [userId]);

// ---------- Skill levels and kitchen tools ----------

test('posting and editing a recipe saves its skill level and tools, and the page shows them', async () => {
  const alice = await site.client(1);
  const oven = await toolId('oven');
  const response = await alice.request('/recipes/new', {
    _csrf: alice.token, title: 'Roast carrots', ingredients: 'Carrots', directions: 'Roast.',
    skill_level: 'intermediate', 'tools[]': String(oven),
  });
  assert.equal(response.status, 303);
  const id = Number(response.headers.get('location').match(/\d+/)[0]);
  assert.equal((await db.one('SELECT skill_level FROM recipes WHERE recipe_id = $1', [id])).skill_level, 'intermediate');
  assert.deepEqual(await db.any('SELECT tool_id FROM recipe_tools WHERE recipe_id = $1', [id]), [{ tool_id: oven }]);
  const html = await (await alice.request(`/recipes/${id}`)).text();
  assert.match(html, /skill-tag skill-intermediate">Intermediate/);
  assert.match(html, /You’ll need:.*Oven/s);

  const form = await (await alice.request(`/recipes/${id}/edit`)).text();
  assert.match(form, /<option value="intermediate" selected>/);
  assert.match(form, new RegExp(`value="${oven}" checked`));
  const edit = await alice.request(`/recipes/${id}/edit`, {
    _csrf: alice.token, title: 'Roast carrots', ingredients: 'Carrots', directions: 'Roast.', skill_level: '',
  });
  assert.equal(edit.status, 303);
  assert.equal((await db.one('SELECT skill_level FROM recipes WHERE recipe_id = $1', [id])).skill_level, null);
  assert.equal((await db.any('SELECT 1 FROM recipe_tools WHERE recipe_id = $1', [id])).length, 0);
});

test('unknown skill levels and tools are rejected without saving', async () => {
  const alice = await site.client(1);
  const base = { _csrf: alice.token, title: 'Bad', ingredients: 'X', directions: 'Y' };
  const badLevel = await alice.request('/recipes/new', { ...base, skill_level: 'expert' });
  assert.equal(badLevel.status, 400);
  assert.match(await badLevel.text(), /Choose a skill level/);
  const badTool = await alice.request('/recipes/new', { ...base, 'tools[]': '99999' });
  assert.equal(badTool.status, 400);
  assert.match(await badTool.text(), /Choose kitchen tools/);
  assert.equal((await db.one("SELECT COUNT(*)::int AS n FROM recipes WHERE title = 'Bad'")).n, 0);
});

test('the skill filter and "only recipes I can make" filter narrow search results', async () => {
  const alice = await site.client(1);
  const beginner = await (await alice.request('/recipes?level=beginner')).text();
  assert.match(beginner, /Alice toast/);
  assert.match(beginner, /Official smoothie/);
  assert.doesNotMatch(beginner, /Bob souffle/);
  assert.match(beginner, /<option value="beginner" selected>/);
  // The Discover feed shows the level under each title too.
  assert.match(await (await alice.request('/discover')).text(), /feed-title-2[\s\S]*?class="skill-tag skill-advanced">Advanced</);

  // With no tools, only recipes needing no special tools show.
  const noTools = await (await alice.request('/recipes?tools=mine')).text();
  assert.match(noTools, /Alice toast/);
  assert.doesNotMatch(noTools, /Bob souffle|Official smoothie/);

  const saved = await alice.request('/recipes/kitchen', { _csrf: alice.token, tools: String(await toolId('oven')) });
  assert.equal(saved.status, 303);
  assert.match(await (await alice.request('/recipes/kitchen?saved=1')).text(), /Your kitchen has been saved/);
  const withOven = await (await alice.request('/recipes?tools=mine&level=advanced')).text();
  assert.match(withOven, /Bob souffle/);
  assert.doesNotMatch(withOven, /Official smoothie|Alice toast/);
  // Pagination and topic links keep the filters.
  assert.match(withOven, /level(?:=|&#x3D;)advanced/);

  assert.equal((await alice.request('/recipes/kitchen', { _csrf: alice.token, tools: 'oven' })).status, 400);
  assert.equal((await alice.request('/recipes/kitchen', { tools: '1' })).status, 403);
  // A made-up level is ignored rather than breaking the page.
  assert.equal((await alice.request("/recipes?level=x'%20OR%201=1--")).status, 200);
});

// ---------- Notifications ----------

test('follows, comments, and saves notify the right person once, never yourself', async () => {
  const alice = await site.client(1);
  const bob = await site.client(2);
  assert.equal((await alice.request('/follow/2', { _csrf: alice.token })).status, 303);
  assert.equal((await alice.request('/recipes/2/comments', { _csrf: alice.token, body: 'Looks great' })).status, 303);
  await alice.request('/recipes/2/save', { _csrf: alice.token });
  await alice.request('/recipes/2/unsave', { _csrf: alice.token });
  await alice.request('/recipes/2/save', { _csrf: alice.token });
  // Your own recipe and official recipes notify nobody.
  await bob.request('/recipes/2/save', { _csrf: bob.token });
  await alice.request('/recipes/3/save', { _csrf: alice.token });
  const bobs = await notifications(2);
  assert.deepEqual(bobs.map(row => row.kind).sort(), ['comment', 'follow', 'save']);
  assert.ok(bobs.every(row => row.actor_id === 1));
  assert.deepEqual(await notifications(1), []);

  const page = await (await bob.request('/recipes')).text();
  assert.match(page, /class="notification-count" aria-hidden="true">3</);
  const list = await (await bob.request('/notifications')).text();
  assert.match(list, /<strong>Alice A<\/strong> started following you/);
  assert.match(list, /commented on <strong>Bob souffle<\/strong>/);
  assert.match(list, /href="\/recipes\/2#comments"/);
  assert.match(list, /notification-row is-new/);
  assert.ok((await notifications(2)).every(row => row.read_at));
  assert.doesNotMatch(await (await bob.request('/recipes')).text(), /notification-count/);

  assert.equal((await bob.request('/notifications/clear', { _csrf: bob.token })).status, 303);
  assert.deepEqual(await notifications(2), []);
  assert.match(await (await bob.request('/notifications')).text(), /You’re all caught up/);
  assert.equal((await (await site.client()).request('/notifications')).status, 302);
});

test('follow requests notify, cancelling withdraws, and accepting tells the requester', async () => {
  await db.none('UPDATE users SET is_private = TRUE WHERE user_id = 2');
  const alice = await site.client(1);
  const bob = await site.client(2);
  await alice.request('/follow/2', { _csrf: alice.token });
  assert.deepEqual((await notifications(2)).map(row => row.kind), ['follow_request']);
  await alice.request('/follow/cancel/2', { _csrf: alice.token });
  assert.deepEqual(await notifications(2), []);
  await alice.request('/follow/2', { _csrf: alice.token });
  assert.match(await (await bob.request('/notifications')).text(), /asked to follow you[\s\S]*href="\/follow\/requests"|href="\/follow\/requests"[\s\S]*asked to follow you/);
  assert.equal((await bob.request('/follow/accept/1', { _csrf: bob.token })).status, 303);
  assert.deepEqual(await notifications(2), []);
  assert.deepEqual((await notifications(1)).map(row => row.kind), ['follow_accepted']);
});

// ---------- Ingredient swaps ----------

const { matchTerm, normalizeTerm } = require('../src/recipes/swaps');
const { computeStreaks, todayIn, loadCookStats } = require('../src/recipes/streaks');

// TRUNCATE users ... CASCADE also empties ingredient_swaps, so put back the built-ins these tests use.
async function seedSwapRecipe() {
  await db.engine.exec(`
    INSERT INTO ingredient_swaps (term, swap, note) VALUES
      ('buttermilk', '1 cup milk + 1 tbsp lemon juice', 'Let it sit 5 minutes.'),
      ('egg', '1 tbsp ground flaxseed + 3 tbsp water', NULL);
    INSERT INTO ingredients (name) VALUES ('Low-fat buttermilk'), ('Peanut butter'), ('Eggs');
    INSERT INTO recipe_ingredients (recipe_id, ingredient_id) VALUES (1, 1), (1, 2), (1, 3), (2, 2);`);
}

test('recipes show swaps for their ingredients, and only the right ones', async () => {
  await seedSwapRecipe();
  const bob = await site.client(2);
  const html = await (await bob.request('/recipes/1')).text();
  assert.match(html, /Instead of Low-fat buttermilk/);
  assert.match(html, /1 cup milk \+ 1 tbsp lemon juice/);
  assert.match(html, /Instead of Eggs/);
  assert.doesNotMatch(html, /Instead of Peanut butter/);
  assert.match(html, /class="swap-hint" href="#swaps"/);
  assert.match(html, /From PlateShare/);
});

test('cooks can suggest swaps, vote them helpful, and remove their own', async () => {
  await seedSwapRecipe();
  const alice = await site.client(1);
  const bob = await site.client(2);
  const add = await bob.request('/recipes/1/swaps', { _csrf: bob.token, ingredient_id: '2', swap: '  Sunflower seed butter ', note: 'Nut-free.' });
  assert.equal(add.status, 303);
  assert.equal(add.headers.get('location'), '/recipes/1?swap=added#swaps');
  const swap = await db.one("SELECT swap_id, term, swap, submitted_by FROM ingredient_swaps WHERE submitted_by = 2");
  assert.deepEqual([swap.term, swap.swap], ['peanut butter', 'Sunflower seed butter']);
  const page = await (await alice.request('/recipes/1')).text();
  assert.match(page, /Instead of Peanut butter/);
  assert.match(page, /From @bob/);
  // The same swap shows on every recipe with that ingredient.
  assert.match(await (await alice.request('/recipes/2')).text(), /Sunflower seed butter/);

  for (const [body, status, message] of [
    [{ ingredient_id: '2', swap: 'sunflower SEED butter' }, 400, /already listed/],
    [{ ingredient_id: '99', swap: 'Something' }, 400, /Pick an ingredient from this recipe/],
    [{ ingredient_id: '2', swap: '   ' }, 400, /Write what to use instead/],
    [{ ingredient_id: '2', swap: 'x'.repeat(101) }, 400, /under 100 characters/],
  ]) {
    const response = await bob.request('/recipes/1/swaps', { _csrf: bob.token, ...body });
    assert.equal(response.status, status);
    assert.match(await response.text(), message);
  }
  assert.equal((await bob.request('/recipes/1/swaps', { ingredient_id: '2', swap: 'No token' })).status, 403);

  // Helpful votes toggle, and you can't vote for your own swap.
  await alice.request(`/recipes/1/swaps/${swap.swap_id}/helpful`, { _csrf: alice.token });
  assert.match(await (await alice.request('/recipes/1')).text(), /aria-pressed="true">\s*<span aria-hidden="true">👍<\/span> Helpful · 1/);
  await alice.request(`/recipes/1/swaps/${swap.swap_id}/helpful`, { _csrf: alice.token });
  await bob.request(`/recipes/1/swaps/${swap.swap_id}/helpful`, { _csrf: bob.token });
  assert.equal((await db.one('SELECT COUNT(*)::int AS n FROM ingredient_swap_votes')).n, 0);

  // Only the person who suggested it can remove it.
  await alice.request(`/recipes/1/swaps/${swap.swap_id}/delete`, { _csrf: alice.token });
  assert.equal((await db.one('SELECT COUNT(*)::int AS n FROM ingredient_swaps WHERE submitted_by = 2')).n, 1);
  assert.equal((await bob.request(`/recipes/1/swaps/${swap.swap_id}/delete`, { _csrf: bob.token })).status, 303);
  assert.equal((await db.one('SELECT COUNT(*)::int AS n FROM ingredient_swaps WHERE submitted_by = 2')).n, 0);

  // Private recipes you can't see don't take swaps.
  await db.none('UPDATE users SET is_private = TRUE WHERE user_id = 3');
  await db.none("INSERT INTO recipes (user_id, title, directions) VALUES (3, 'Cara secret', 'Shh.')");
  assert.equal((await bob.request('/recipes/4/swaps', { _csrf: bob.token, ingredient_id: '2', swap: 'Tahini' })).status, 404);
});

test('swap matching picks the most specific ingredient and skips look-alikes', () => {
  const terms = ['sugar', 'brown sugar', 'butter', 'milk', 'garlic', 'basil', 'egg', 'almond milk'];
  assert.equal(matchTerm('Light Brown Sugar', terms), 'brown sugar');
  assert.equal(matchTerm('unsalted butter', terms), 'butter');
  assert.equal(matchTerm('Large eggs', terms), 'egg');
  assert.equal(matchTerm('peanut butter', terms), null);
  assert.equal(matchTerm('eggplant', terms), null);
  assert.equal(matchTerm('garlic powder', terms), null);
  assert.equal(matchTerm('dried basil', terms), null);
  assert.equal(matchTerm('olive oil spray', [...terms, 'olive oil']), null);
  assert.equal(matchTerm('red decorating sugar', terms), null);
  assert.equal(matchTerm('Unsweetened almond milk', terms), 'almond milk');
  assert.equal(normalizeTerm('  Jalapeño  Peppers! '), 'jalapeno peppers');
  assert.equal(normalizeTerm("Confectioners' sugar"), 'confectioners sugar');
});

// ---------- Cooking streaks and badges ----------

test('streaks count days in a row and stay alive until the day after', () => {
  const days = ['2026-12-02', '2026-12-01', '2026-11-30', '2026-11-20', '2026-11-19'];
  assert.deepEqual(computeStreaks(days, '2026-12-02'), { current: 3, best: 3 });
  assert.deepEqual(computeStreaks(days, '2026-12-03'), { current: 3, best: 3 });
  assert.deepEqual(computeStreaks(days, '2026-12-04'), { current: 0, best: 3 });
  assert.deepEqual(computeStreaks([], '2026-12-04'), { current: 0, best: 0 });
  assert.deepEqual(computeStreaks(['2026-02-28', '2026-03-01', '2026-03-01'], '2026-03-01'), { current: 2, best: 2 });
  // 10pm in Denver is already tomorrow in UTC, but it's still today for the cook.
  assert.equal(todayIn('America/Denver', new Date('2026-12-03T05:00:00Z')), '2026-12-02');
});

test('logging a meal builds a streak, unlocks badges once, and can be undone', async () => {
  const alice = await site.client(1);
  const bob = await site.client(2);
  // Cooks voted Bob's souffle advanced, so it counts for Big leagues.
  await db.engine.exec(`INSERT INTO users (username, password_hash) VALUES ('dan', 'hash');
    INSERT INTO difficulty_votes (recipe_id, user_id, level) VALUES (2, 1, 3), (2, 3, 3), (2, 4, 3);`);
  const first = await alice.request('/recipes/2/cooked', { _csrf: alice.token });
  assert.equal(first.status, 303);
  assert.equal(first.headers.get('location'), '/recipes/2?cooked=1&badges=first-dish%2Cbig-leagues#made-it');
  const page = await (await alice.request('/recipes/2?cooked=1&badges=first-dish%2Cbig-leagues')).text();
  assert.match(page, /New badge: First dish/);
  assert.match(page, /New badge: Big leagues/);
  assert.match(page, /Made today/);
  assert.match(page, /You’ve made this once/);
  assert.match(page, /1-day streak/);

  // Logging again the same day doesn't double count or re-award.
  const again = await alice.request('/recipes/2/cooked', { _csrf: alice.token });
  assert.equal(again.headers.get('location'), '/recipes/2?cooked=1#made-it');
  assert.equal((await db.one('SELECT COUNT(*)::int AS n FROM cook_logs')).n, 1);
  // A badge you don't have can't be faked in the link.
  assert.doesNotMatch(await (await alice.request('/recipes/2?cooked=1&badges=habit')).text(), /New badge/);

  // Say she actually cooked the souffle yesterday and the smoothie the day before.
  // Logging today then makes it a 3-day streak.
  const today = todayIn();
  const minus = n => new Date(Date.parse(`${today}T00:00:00Z`) - n * 86400000).toISOString().slice(0, 10);
  assert.equal((await alice.request('/recipes/2/cooked/undo', { _csrf: alice.token })).status, 303);
  await db.none('INSERT INTO cook_logs (user_id, recipe_id, cooked_on) VALUES (1, 2, $1::date), (1, 3, $2::date)', [minus(1), minus(2)]);
  const third = await alice.request('/recipes/1/cooked', { _csrf: alice.token });
  assert.equal(third.headers.get('location'), '/recipes/1?cooked=1&badges=on-a-roll#made-it');
  const stats = await loadCookStats(db, 1);
  assert.equal(stats.currentStreak, 3);
  assert.equal(stats.recipes, 3);

  // Profiles show the streak; locked badges only on your own.
  const own = await (await alice.request('/profile/alice')).text();
  assert.match(own, /Badges · 3 of 9/);
  assert.match(own, /badge-card is-locked/);
  const theirs = await (await bob.request('/profile/alice')).text();
  assert.match(theirs, /Badges · 3</);
  assert.doesNotMatch(theirs, /is-locked/);
  await db.none('UPDATE users SET is_private = TRUE WHERE user_id = 1');
  assert.doesNotMatch(await (await bob.request('/profile/alice')).text(), /Cooking streak/);

  // Cook mode sends you back to cook mode; undo removes today's log.
  const fromCook = await alice.request('/recipes/3/cooked', { _csrf: alice.token, from: 'cook' });
  assert.match(fromCook.headers.get('location'), /^\/recipes\/3\/cook\?cooked=1/);
  assert.match(await (await alice.request('/recipes/3/cook')).text(), /Made today/);
  assert.equal((await alice.request('/recipes/3/cooked/undo', { _csrf: alice.token })).status, 303);
  assert.equal((await db.one('SELECT COUNT(*)::int AS n FROM cook_logs WHERE recipe_id = 3 AND cooked_on = $1::date', [today])).n, 0);
  assert.equal((await alice.request('/recipes/2/cooked', {})).status, 403);
});

test('helpful votes on your swaps count toward the Swap helper badge', async () => {
  await seedSwapRecipe();
  await db.engine.exec(`INSERT INTO users (username, password_hash) VALUES ('dan', 'hash');
    INSERT INTO ingredient_swaps (term, swap, submitted_by) VALUES ('peanut butter', 'Tahini', 2);
    INSERT INTO ingredient_swap_votes (swap_id, user_id)
      SELECT swap_id, u FROM ingredient_swaps, UNNEST(ARRAY[1, 3, 4]) AS u WHERE submitted_by = 2;`);
  assert.equal((await loadCookStats(db, 2)).helpfulVotes, 3);
  assert.match(await (await (await site.client(2)).request('/profile/bob')).text(), /badge-card">\s*<span class="badge-medal" aria-hidden="true">🔄/);
});

// ---------- Kitchen rank ----------

const { kitchenRank } = require('../src/recipes/cook-level');

test('kitchen rank climbs with points, and the top spots need advanced recipes', () => {
  assert.deepEqual(kitchenRank({}), {
    title: 'Dishwasher', icon: '🧽', blurb: 'Everyone starts at the sink.', rank: 0, points: 0,
    next: { title: 'Prep Cook', icon: '🔪', needs: '10 more points', percent: 0 },
  });
  // 6 beginner (12) + 3 intermediate (15) + 1 advanced (10) = 37 points.
  const mid = kitchenRank({ beginner: 6, intermediate: 3, advanced: 1 });
  assert.equal(mid.points, 37);
  assert.equal(mid.title, 'Prep Cook');
  assert.equal(mid.next.needs, '3 more points');
  assert.equal(mid.next.percent, 90);
  // Lots of easy recipes alone stall at Line Cook until some advanced ones come in.
  const easy = kitchenRank({ beginner: 60 });
  assert.equal(easy.title, 'Line Cook');
  assert.equal(easy.next.needs, '2 more advanced recipes');
  assert.equal(easy.next.percent, 0);
  assert.equal(kitchenRank({ beginner: 45, advanced: 1 }).next.needs, '1 more advanced recipe');
  assert.equal(kitchenRank({ beginner: 40, advanced: 1 }).next.needs, '10 more points and 1 more advanced recipe');
  const top = kitchenRank({ advanced: 50 });
  assert.equal(top.title, 'Executive Chef');
  assert.equal(top.next, null);
});

test('only your first 3 new recipes a day earn points, and your own never do', () => {
  const { pointsFromCooks } = require('../src/recipes/cook-level');
  const day = (level, firstDay) => ({ level, firstDay });
  const result = pointsFromCooks([
    day('beginner', '2026-12-01'), day('beginner', '2026-12-01'), day('advanced', '2026-12-01'),
    day('intermediate', '2026-12-01'), day('beginner', '2026-12-01'),
    day('own', '2026-12-01'), day('unrated', '2026-12-02'),
  ]);
  // The best 3 that day count: advanced, intermediate, one beginner.
  assert.deepEqual(result, { counted: { beginner: 1, intermediate: 1, advanced: 1, unrated: 1 }, own: 1, overLimit: 2 });
});

test('profiles show kitchen rank, without leaking private recipes or private accounts', async () => {
  const today = todayIn();
  const minus = n => new Date(Date.parse(`${today}T00:00:00Z`) - n * 86400000).toISOString().slice(0, 10);
  await db.none(`INSERT INTO cook_logs (user_id, recipe_id, cooked_on) VALUES
    (1, 1, $1::date), (1, 2, $1::date), (1, 3, $2::date), (1, 3, $1::date)`, [minus(3), minus(1)]);
  const alice = await site.client(1);
  const cara = await site.client(3);

  // Her own toast earns nothing, Bob's souffle has no votes yet (2), the official smoothie is beginner (2).
  const own = await (await alice.request('/profile/alice')).text();
  assert.match(own, /id="kitchen-rank"/);
  assert.match(own, /<strong>4<\/strong><span>points/);
  assert.match(own, />Dishwasher</);
  assert.match(own, /6 more points to make <strong>Prep Cook/);
  assert.match(own, /Plus 1 recipe from other cooks still waiting on difficulty votes \(\+2 pts/);
  assert.match(own, /Not counted: 1 of your own recipe\./);
  assert.doesNotMatch(own, / \/ \d/);
  assert.match(own, /Bob souffle/);
  assert.match(own, /×2/);

  // Bob goes private: Cara (not a follower) doesn't see his souffle on Alice's profile or in her points.
  await db.none('UPDATE users SET is_private = TRUE WHERE user_id = 2');
  const fromCara = await (await cara.request('/profile/alice')).text();
  assert.match(fromCara, /<strong>2<\/strong><span>points/);
  assert.doesNotMatch(fromCara, /Not counted/);
  assert.doesNotMatch(fromCara, /Bob souffle/);

  // Alice goes private: only Alice and her approved followers see it.
  await db.none('UPDATE users SET is_private = TRUE WHERE user_id = 1');
  await db.none('INSERT INTO follows (follower_id, following_id) VALUES (2, 1)');
  assert.doesNotMatch(await (await cara.request('/profile/alice')).text(), /kitchen-rank|Kitchen rank|Dishwasher/);
  assert.match(await (await (await site.client(2)).request('/profile/alice')).text(), /id="kitchen-rank"/);
  assert.match(await (await alice.request('/profile/alice')).text(), /id="kitchen-rank"/);
});

// ---------- Difficulty votes ----------

test('cooks who made a recipe vote on how hard it was, and the average sets its level', async () => {
  await db.engine.exec("INSERT INTO users (username, password_hash) VALUES ('dan', 'hash')");
  const [alice, bob, cara, dan] = await Promise.all([1, 2, 3, 4].map(id => site.client(id)));
  const vote = (client, level, recipe = 2) =>
    client.request(`/recipes/${recipe}/difficulty`, { _csrf: client.token, level });

  // You have to have made it, it can't be yours, and PlateShare recipes don't take votes.
  assert.equal((await vote(alice, 'advanced')).status, 403);
  // Before you've made it there's no vote form, just the status.
  const before = await (await alice.request('/recipes/2')).text();
  assert.match(before, /Author says Advanced · 3 more cook votes to set the level/);
  assert.doesNotMatch(before, /How hard was it\?/);
  await alice.request('/recipes/2/cooked', { _csrf: alice.token });
  assert.equal((await vote(bob, 'beginner')).status, 403);
  assert.doesNotMatch(await (await bob.request('/recipes/2')).text(), /How hard was it\?/);
  assert.equal((await vote(alice, 'impossible')).status, 400);
  await alice.request('/recipes/3/cooked', { _csrf: alice.token });
  assert.equal((await vote(alice, 'advanced', 3)).status, 400);
  assert.equal((await alice.request('/recipes/2/difficulty', { level: 'advanced' })).status, 403);

  const first = await vote(alice, 'advanced');
  assert.equal(first.status, 303);
  assert.equal(first.headers.get('location'), '/recipes/2?voted=1#made-it');
  const page = await (await alice.request('/recipes/2?voted=1')).text();
  assert.match(page, /Thanks! You voted Advanced/);
  assert.match(page, /Author says Advanced · 2 more cook votes to set the level/);
  assert.match(page, /value="advanced" class="btn btn-sm btn-success" aria-pressed="true"/);

  // Two more cooks say intermediate: (3 + 2 + 2) / 3 rounds to intermediate.
  for (const cook of [cara, dan]) {
    await cook.request('/recipes/2/cooked', { _csrf: cook.token });
    assert.equal((await vote(cook, 'intermediate')).status, 303);
  }
  assert.equal((await db.one('SELECT voted_level FROM recipes WHERE recipe_id = 2')).voted_level, 'intermediate');
  assert.match(await (await alice.request('/recipes/2')).text(),
    /Cooks say <span class="skill-tag skill-intermediate">Intermediate<\/span> · 3 votes/);
  // Lists and the level filter use the vote, not the author's pick.
  assert.match(await (await alice.request('/recipes?level=intermediate')).text(), /Bob souffle/);
  assert.doesNotMatch(await (await alice.request('/recipes?level=advanced')).text(), /Bob souffle/);
  // And it earns intermediate points (5) on Alice's kitchen rank: 5 + 2 for the smoothie.
  assert.match(await (await alice.request('/profile/alice')).text(), /<strong>7<\/strong><span>points/);

  // Changing a vote re-averages; losing a voter drops back below 3 votes.
  await vote(alice, 'beginner');
  assert.equal((await db.one('SELECT voted_level FROM recipes WHERE recipe_id = 2')).voted_level, 'intermediate');
  await db.none('DELETE FROM users WHERE user_id = 4');
  assert.equal((await db.one('SELECT voted_level FROM recipes WHERE recipe_id = 2')).voted_level, null);
});

// ---------- Feature tour ----------

test('new sign-ups see the feature tour once after setup; other accounts never get stuck in it', async () => {
  // Accounts made outside sign-up (like these test users) go straight to Discover.
  const alice = await site.client(1);
  assert.equal((await alice.request('/discover')).status, 200);

  // Someone who signed up through the app and finished setup gets the tour on their first Discover visit.
  await db.engine.exec("INSERT INTO users (username, password_hash, onboarding_completed) VALUES ('dan', 'hash', FALSE)");
  assert.equal((await db.one("SELECT tour_seen FROM users WHERE username = 'dan'")).tour_seen, false);
  const dan = await site.client(4);
  // Setup isn't done yet, so Discover doesn't send them to the tour.
  assert.equal((await dan.request('/discover')).status, 200);
  await db.none('UPDATE users SET onboarding_completed = TRUE WHERE user_id = 4');
  const first = await dan.request('/discover');
  assert.equal(first.status, 302);
  assert.equal(first.headers.get('location'), '/tour');

  const card = await (await dan.request('/tour')).text();
  assert.match(card, /Quick tour · 1 of 5/);
  assert.match(card, /Your feed, picked for you/);
  assert.match(card, /href="\/tour\?step(?:=|&#x3D;)2"[^>]*>Next/);
  assert.match(card, /Skip tour/);
  const last = await (await dan.request('/tour?step=5')).text();
  assert.match(last, /Start cooking/);
  assert.doesNotMatch(last, /Skip tour/);
  for (const step of ['0', '6', 'x', '10']) assert.equal((await dan.request('/tour?step=' + step)).status, 400, step);

  // Finishing (or skipping) marks it seen, and Discover works from then on.
  assert.equal((await dan.request('/tour/done', {})).status, 403);
  const done = await dan.request('/tour/done', { _csrf: dan.token });
  assert.equal(done.status, 303);
  assert.equal(done.headers.get('location'), '/discover');
  assert.equal((await dan.request('/discover')).status, 200);
  // The points card stays reachable from the profile.
  assert.match(await (await dan.request('/tour?step=3')).text(), /Climb the kitchen/);
  assert.match(await (await alice.request('/profile/alice')).text(), /href="\/tour\?step(?:=|&#x3D;)3">How points work/);
});

// ---------- YouTube import ----------

// Each test gets its own users: the 5-second import cooldown is per user and outlives a test.
const freshCook = async userId => {
  await db.none("INSERT INTO users (user_id, username, password_hash) VALUES ($1, $2, 'hash')", [userId, `cook${userId}`]);
  return site.client(userId);
};
const importAs = (client, url) => client.request('/recipes/import', { _csrf: client.token, url });

const tacoRecipe = {
  found: true, title: 'Crispy Birria Tacos', description: 'Cheesy dipped tacos.', cuisine: 'Mexican',
  ingredients: ['2 lb beef chuck', '3 dried guajillo chiles', '1 cup shredded oaxaca cheese', '12 corn tortillas', '2 lb beef chuck'],
  steps: ['Simmer the beef with the chiles for 3 hours.', 'Dip tortillas in the broth, fill with beef and cheese.', 'Crisp in a pan until golden.'],
  prep_minutes: 20, cook_minutes: 180, servings: 6,
};

test('only YouTube Shorts and video links are accepted', () => {
  const watch = id => ({ id, videoUrl: `https://www.youtube.com/watch?v=${id}` });
  assert.deepEqual(youtubeVideo('https://www.youtube.com/shorts/abcdefghijk'), watch('abcdefghijk'));
  assert.deepEqual(youtubeVideo('youtube.com/shorts/abcdefghijk?feature=share'), watch('abcdefghijk'));
  assert.deepEqual(youtubeVideo('https://m.youtube.com/watch?v=abc_efg-ijk&t=10'), watch('abc_efg-ijk'));
  assert.deepEqual(youtubeVideo('https://youtu.be/abcdefghijk?si=share'), watch('abcdefghijk'));
  for (const url of ['https://www.tiktok.com/@cook/video/123', 'https://www.instagram.com/reel/Cabc/',
    'https://www.allrecipes.com/recipe/1', 'https://youtube.com/@somechannel', 'https://www.youtube.com/shorts/short',
    'https://youtube.com.evil.example/shorts/abcdefghijk', 'javascript:alert(1)', '']) {
    assert.equal(youtubeVideo(url), null, url);
  }
  assert.deepEqual(parseIngredientLine('1 1/2 cups all-purpose flour, sifted'),
    { name: 'all-purpose flour', quantity: '1.5', unit: 'cups', notes: 'sifted' });
  assert.deepEqual(parseIngredientLine('½ tsp. salt'), { name: 'salt', quantity: '0.5', unit: 'tsp', notes: '' });
  assert.deepEqual(parseIngredientLine('2-3 cloves garlic'), { name: 'garlic', quantity: '2', unit: 'cloves', notes: '' });
  assert.equal(parseIngredientLine('   '), null);
});

test('a YouTube Short becomes a recipe form to review, with the thumbnail as the photo', async () => {
  fakeVideo = () => tacoRecipe;
  const alice = await freshCook(201);
  assert.match(await (await alice.request('/recipes/import')).text(), /Import from YouTube/);
  const response = await importAs(alice, 'youtube.com/shorts/abcdefghijk');
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.deepEqual(videoCalls, [{ videoUrl: 'https://www.youtube.com/watch?v=abcdefghijk' }]);
  assert.match(html, /Imported from YouTube/);
  assert.match(html, /value="Crispy Birria Tacos"/);
  assert.match(html, /value="beef chuck"/);
  assert.match(html, /also 2 lb beef chuck/);
  assert.match(html, /1\. Simmer the beef with the chiles for 3 hours\./);
  assert.match(html, /<option value="advanced" selected>/);
  assert.match(html, /i\.ytimg\.com\/vi\/abcdefghijk\/hqdefault\.jpg/);
  assert.match(html, /name="source_url" value="https:\/\/www\.youtube\.com\/watch\?v(?:=|&#x3D;)abcdefghijk"/);
  // Nothing is saved until the cook presses Post.
  assert.equal((await db.one('SELECT COUNT(*)::int AS n FROM recipes')).n, 3);
});

test('TikTok, Reels, and recipe websites are told only YouTube works, without calling Gemini', async () => {
  const alice = await freshCook(202);
  for (const url of ['https://www.tiktok.com/@cook/video/7300000000000000000', 'https://www.instagram.com/reel/Cabc123/',
    'https://cooking.example.com/stew', 'not a link']) {
    const response = await importAs(alice, url);
    assert.equal(response.status, 400, url);
    assert.match(await response.text(), /Only YouTube links work right now/, url);
  }
  const empty = await importAs(alice, '');
  assert.equal(empty.status, 400);
  assert.match(await empty.text(), /Paste a YouTube Shorts or video link\./);
  assert.equal(videoCalls.length, 0);
  // Without the CSRF token nothing happens.
  assert.equal((await alice.request('/recipes/import', { url: 'https://youtu.be/abcdefghijk' })).status, 403);
});

test('videos without a recipe, a missing AI key, Gemini errors, and repeat clicks all say what to do', async () => {
  const noRecipe = await importAs(await freshCook(211), 'https://youtu.be/abcdefghijk');
  assert.equal(noRecipe.status, 422);
  assert.match(await noRecipe.text(), /couldn’t find a recipe in that video/);

  const cook = await freshCook(212);
  fakeVideo = () => { const error = new Error('AI_API_KEY or AI_MODEL is not set.'); error.reason = 'not_configured'; throw error; };
  const offline = await importAs(cook, 'https://youtu.be/abcdefghijk');
  assert.equal(offline.status, 503);
  assert.match(await offline.text(), /isn’t set up on this server yet/);
  const tooSoon = await importAs(cook, 'https://youtu.be/abcdefghijk');
  assert.equal(tooSoon.status, 429);

  fakeVideo = () => { throw new Error('boom'); };
  const broken = await importAs(await freshCook(213), 'https://youtu.be/abcdefghijk');
  assert.equal(broken.status, 502);
  assert.match(await broken.text(), /couldn’t read that video just now/);
});

test('the Gemini reader sends the video, checks the answer, and falls back once', async () => {
  const calls = [];
  const answer = (status, body) => ({ ok: status === 200, status, json: async () => body });
  const reply = data => answer(200, { candidates: [{ content: { parts: [{ text: JSON.stringify(data) }] } }] });
  const fetchImpl = async (url, init) => {
    calls.push({ model: url.match(/models\/([^:]+)/)[1], body: JSON.parse(init.body), key: init.headers['x-goog-api-key'] });
    return calls.length === 1 ? answer(503, {}) : reply({ ...tacoRecipe, title: 'Birria #tacos @queen', steps: ['1. Simmer it.'] });
  };
  const recipe = await recipeFromVideo({ videoUrl: 'https://www.youtube.com/watch?v=abcdefghijk' },
    { fetchImpl, apiKey: 'test-key', model: 'main-model', fallbackModel: 'backup-model' });
  assert.deepEqual(calls.map(call => call.model), ['main-model', 'backup-model']);
  assert.equal(calls[0].key, 'test-key');
  assert.deepEqual(calls[0].body.contents[0].parts[0], { file_data: { file_uri: 'https://www.youtube.com/watch?v=abcdefghijk' } });
  assert.equal(recipe.title, 'Birria');
  assert.deepEqual(recipe.steps, ['Simmer it.']);

  const video = { videoUrl: 'https://www.youtube.com/watch?v=abcdefghijk' };
  await assert.rejects(recipeFromVideo(video, { apiKey: '', model: 'm' }), error => error.reason === 'not_configured');
  // A wrong key doesn't get retried on the fallback model.
  let tries = 0;
  await assert.rejects(recipeFromVideo(video, {
    fetchImpl: async () => { tries += 1; return answer(403, {}); }, apiKey: 'k', model: 'm', fallbackModel: 'f',
  }), error => error.status === 403);
  assert.equal(tries, 1);

  assert.equal(parseRecipe({ found: true, title: 'Nothing', ingredients: [], steps: [] }).found, false);
  assert.equal(parseRecipe({ found: true, title: 'Soup', ingredients: ['water'], steps: [], servings: 9999 }).servings, null);
});
