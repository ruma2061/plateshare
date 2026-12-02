const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { createDatabase } = require('./helpers/database');
const { createSite } = require('./helpers/site');
const { scoreFor } = require('../src/recipes/rating');
let db, site;

before(async () => { db = await createDatabase(); site = await createSite(db); });
after(async () => { await site?.close(); await db?.engine.close(); });
beforeEach(async () => {
  await db.engine.exec(`
    TRUNCATE users, recipes, ratings, saved_recipes, ingredients RESTART IDENTITY CASCADE;
    INSERT INTO users (username, password_hash) VALUES ('alice', 'hash'), ('bob', 'hash');
    INSERT INTO recipes (user_id, title, directions) VALUES (1, 'Garden soup', 'Simmer.'), (2, 'Lemon pasta', 'Boil.');
    INSERT INTO recipes (title, directions, recipe_type) VALUES
      ('Official rice', 'Boil rice.', 'official'), ('Tacos', 'Fold.', 'official'), ('Pancakes', 'Flip.', 'official');
  `);
});

const myRatings = () => db.any(`SELECT recipe_id, sentiment, rank_position, score::float AS score, rating
  FROM ratings WHERE user_id = 1 ORDER BY sentiment, rank_position`);

async function readQuestion(page) {
  assert.equal(page.status, 200);
  const html = await page.text();
  const action = html.match(/action="([^"]+\/rate\/answer[^"]*)"/)?.[1];
  const step = html.match(/name="step" value="([^"]+)"/)?.[1];
  assert.ok(action && step, 'Comparison question should have a form with its current step');
  return { html, action, step };
}

const submitAnswer = (client, question, answer) => client.request(question.action, {
  _csrf: client.token, answer, step: question.step,
});

async function answerComparison(client, location, answer) {
  return submitAnswer(client, await readQuestion(await client.request(location)), answer);
}

test('first thumbs up saves straight away at 8.5 with no questions', async () => {
  const alice = await site.client(1);
  const res = await alice.request('/recipes/2/rate', { _csrf: alice.token, sentiment: 'like' });
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), '/recipes/2#rating');
  assert.deepEqual(await myRatings(), [{ recipe_id: 2, sentiment: 'like', rank_position: 1, score: 8.5, rating: 4 }]);
});

test('second thumbs up asks one question and ranks by the answer', async () => {
  const alice = await site.client(1);
  await alice.request('/recipes/4/rate', { _csrf: alice.token, sentiment: 'like' }); // Tacos
  const start = await alice.request('/recipes/5/rate', { _csrf: alice.token, sentiment: 'like' }); // Pancakes
  const location = start.headers.get('location');
  assert.match(location, /^\/recipes\/5\/rate\?comparison=/);
  const question = await readQuestion(await alice.request(location));
  assert.match(question.html, /Which was better/);
  assert.match(question.html, /Tacos/);
  const done = await submitAnswer(alice, question, 'better');
  assert.equal(done.headers.get('location'), '/recipes/5#rating');
  assert.deepEqual((await myRatings()).map(r => [r.recipe_id, r.rank_position, r.score]), [[5, 1, 9.3], [4, 2, 7.8]]);
});

test('three recipes land at 9.5 / 8.5 / 7.5 and skip places in the middle', async () => {
  const alice = await site.client(1);
  const rate = id => alice.request(`/recipes/${id}/rate`, { _csrf: alice.token, sentiment: 'like' });
  await rate(4);                             // Tacos
  const pancakes = await rate(5);            // Pancakes vs Tacos
  await answerComparison(alice, pancakes.headers.get('location'), 'better');
  const rice = await rate(3);                // Rice: skip -> middle
  await answerComparison(alice, rice.headers.get('location'), 'skip');
  assert.deepEqual((await myRatings()).map(r => [r.recipe_id, r.score]), [[5, 9.5], [3, 8.5], [4, 7.5]]);
});

test('re-rating moves a recipe to another thumb group and rescores both', async () => {
  const alice = await site.client(1);
  await alice.request('/recipes/4/rate', { _csrf: alice.token, sentiment: 'like' });
  const start = await alice.request('/recipes/5/rate', { _csrf: alice.token, sentiment: 'like' });
  await answerComparison(alice, start.headers.get('location'), 'worse');
  await alice.request('/recipes/4/rate', { _csrf: alice.token, sentiment: 'dislike' });
  assert.deepEqual((await myRatings()).map(r => [r.recipe_id, r.sentiment, r.score]),
    [[4, 'dislike', 2], [5, 'like', 8.5]]);
});


test('authors can rate their own recipe, bad input and CSRF are rejected', async () => {
  const alice = await site.client(1);

  const response = await alice.request('/recipes/1/rate', {
    _csrf: alice.token,
    sentiment: 'like'
  });

  assert.equal(response.status, 303);
  assert.equal(response.headers.get('location'), '/recipes/1#rating');

  assert.equal(
    (await alice.request('/recipes/2/rate', {
      _csrf: alice.token,
      sentiment: 'love'
    })).status,
    400
  );

  assert.equal(
    (await alice.request('/recipes/2/rate', {
      sentiment: 'like'
    })).status,
    403
  );

  assert.deepEqual(await myRatings(), [
    {
      recipe_id: 1,
      sentiment: 'like',
      rank_position: 1,
      score: 8.5,
      rating: 4
    }
  ]);
});

test('guests are sent to login', async () => {
  const guest = await site.client();
  for (const [url, body] of [['/recipes/2/rate', {}], ['/recipes/2/rate'], ['/recipes/2/rate/answer', {}]]) {
    assert.equal((await guest.request(url, body)).headers.get('location'), '/login');
  }
});

test('recipe page shows thumb buttons, then the score once rated', async () => {
  const alice = await site.client(1);
  let html = await (await alice.request('/recipes/2')).text();
  assert.match(html, /You have not rated this recipe/);
  for (const v of ['like', 'ok', 'dislike']) assert.match(html, new RegExp(`name="sentiment" value="${v}"`));
  await alice.request('/recipes/2/rate', { _csrf: alice.token, sentiment: 'like' });
  html = await (await alice.request('/recipes/2')).text();
  assert.match(html, /8\.5 \/ 10/);
  assert.match(html, /aria-pressed="true"/);
  assert.match(await (await alice.request('/recipes')).text(), /Your score: 8\.5 \/ 10/);
  // Authors can now rate their own recipes
  html = await (await alice.request('/recipes/1')).text();

  for (const v of ['like', 'ok', 'dislike']) {
    assert.match(html, new RegExp(`name="sentiment" value="${v}"`));
  }

  assert.doesNotMatch(html, /can’t rate it/);
});

test('comparison page shows both recipes as choices', async () => {
  const alice = await site.client(1);
  await alice.request('/recipes/4/rate', { _csrf: alice.token, sentiment: 'ok' });
  const start = await alice.request('/recipes/5/rate', { _csrf: alice.token, sentiment: 'ok' });
  const html = await (await alice.request(start.headers.get('location'))).text();
  assert.match(html, /Which was better/);
  assert.match(html, /Just tried[\s\S]*Pancakes[\s\S]*Rated before[\s\S]*Tacos/);
  assert.match(html, /About 1 more question\./);
});

test('tabs sharing a login keep separate comparisons and return destinations', async () => {
  const alice = await site.client(1);
  await alice.request('/recipes/4/rate', { _csrf: alice.token, sentiment: 'like' });
  const [onboarding, detail] = await Promise.all([
    alice.request('/recipes/5/rate', { _csrf: alice.token, sentiment: 'like', returnTo: '/onboarding/taste' }),
    alice.request('/recipes/3/rate', { _csrf: alice.token, sentiment: 'like' }),
  ]);
  const onboardingLocation = onboarding.headers.get('location');
  const detailLocation = detail.headers.get('location');
  assert.notEqual(onboardingLocation, detailLocation);
  const [firstOnboarding, firstDetail] = await Promise.all([
    answerComparison(alice, onboardingLocation, 'better'),
    answerComparison(alice, detailLocation, 'worse'),
  ]);
  const finish = async (initial, location, answer) => {
    let res = initial;
    while (res.headers.get('location') === location) {
      res = await answerComparison(alice, location, answer);
    }
    return res;
  };
  const onboardingResult = await finish(firstOnboarding, onboardingLocation, 'better');
  const detailResult = await finish(firstDetail, detailLocation, 'worse');
  assert.equal(onboardingResult.headers.get('location'), '/onboarding/taste');
  assert.equal(detailResult.headers.get('location'), '/recipes/3#rating');
  assert.deepEqual((await myRatings()).map(row => [row.recipe_id, row.rank_position]), [[5, 1], [4, 2], [3, 3]]);
});

test('two tabs can start separate comparisons for the same recipe', async () => {
  const alice = await site.client(1);
  await alice.request('/recipes/4/rate', { _csrf: alice.token, sentiment: 'like' });
  await alice.request('/recipes/3/rate', { _csrf: alice.token, sentiment: 'ok' });
  const first = await alice.request('/recipes/5/rate', { _csrf: alice.token, sentiment: 'like' });
  const second = await alice.request('/recipes/5/rate', { _csrf: alice.token, sentiment: 'ok' });
  const firstLocation = first.headers.get('location');
  const secondLocation = second.headers.get('location');
  assert.notEqual(firstLocation, secondLocation);
  assert.match(await (await alice.request(firstLocation)).text(), /Rated before[\s\S]*Tacos/);
  assert.match(await (await alice.request(secondLocation)).text(), /Rated before[\s\S]*Official rice/);
});

test('comparison links require the original login session and recipe', async () => {
  const alice = await site.client(1);
  const otherLogin = await site.client(1);
  await alice.request('/recipes/4/rate', { _csrf: alice.token, sentiment: 'like' });
  const start = await alice.request('/recipes/5/rate', { _csrf: alice.token, sentiment: 'like' });
  const location = start.headers.get('location');
  const question = await readQuestion(await alice.request(location));

  assert.equal((await otherLogin.request(location)).headers.get('location'), '/recipes/5');
  assert.equal((await submitAnswer(otherLogin, question, 'better')).headers.get('location'), '/recipes/5');
  assert.equal((await alice.request(location.replace('/5/rate', '/3/rate'))).headers.get('location'), '/recipes/3');
  assert.deepEqual((await myRatings()).map(row => row.recipe_id), [4]);
});

test('an expired comparison cannot complete a rating', async () => {
  const alice = await site.client(1);
  await alice.request('/recipes/4/rate', { _csrf: alice.token, sentiment: 'like' });
  const start = await alice.request('/recipes/5/rate', { _csrf: alice.token, sentiment: 'like' });
  const location = start.headers.get('location');
  const question = await readQuestion(await alice.request(location));
  await db.none("UPDATE rating_comparisons SET expires_at = NOW() - INTERVAL '1 second'");
  assert.equal((await alice.request(location)).headers.get('location'), '/recipes/5');
  assert.equal((await submitAnswer(alice, question, 'better')).headers.get('location'), '/recipes/5');
  assert.deepEqual((await myRatings()).map(row => row.recipe_id), [4]);
});

test('a stale answer does not advance a newer question', async () => {
  const alice = await site.client(1);
  await alice.request('/recipes/4/rate', { _csrf: alice.token, sentiment: 'like' });
  const second = await alice.request('/recipes/5/rate', { _csrf: alice.token, sentiment: 'like' });
  await answerComparison(alice, second.headers.get('location'), 'better');
  const third = await alice.request('/recipes/3/rate', { _csrf: alice.token, sentiment: 'like' });
  const location = third.headers.get('location');
  const original = await readQuestion(await alice.request(location));
  assert.match(original.html, /Rated before[\s\S]*Tacos/);
  assert.equal((await submitAnswer(alice, original, 'better')).headers.get('location'), location);
  const updated = await readQuestion(await alice.request(location));
  assert.match(updated.html, /Rated before[\s\S]*Pancakes/);
  assert.notEqual(updated.step, original.step);
  assert.equal((await submitAnswer(alice, original, 'better')).headers.get('location'), location);
  assert.deepEqual((await myRatings()).map(row => row.recipe_id), [5, 4]);
  assert.equal((await submitAnswer(alice, updated, 'worse')).headers.get('location'), '/recipes/3#rating');
  assert.deepEqual((await myRatings()).map(row => row.recipe_id), [5, 3, 4]);
});

test('Rated tab and profile show 10-point scores sorted best first', async () => {
  const alice = await site.client(1);
  const rate = (id, body) => alice.request(`/recipes/${id}/rate${body.answer ? '/answer' : ''}`, { _csrf: alice.token, ...body });
  await rate(4, { sentiment: 'ok' });       // Tacos 5.5
  await rate(5, { sentiment: 'like' });     // Pancakes 8.5
  await rate(3, { sentiment: 'dislike' });  // Rice 2.0
  for (const url of ['/my-recipes?view=rated&sort=rating', '/profile/alice?view=rated&sort=rating']) {
    const html = await (await alice.request(url)).text();
    assert.match(html, /scores out of 10/, url);
    assert.match(html, /Pancakes[\s\S]*8\.5[\s\S]*Tacos[\s\S]*5\.5[\s\S]*Official rice[\s\S]*2\.0/, url);
    assert.doesNotMatch(html, /\/ 5</, url);
  }
});

test('rated collections preserve rank when displayed scores tie', async () => {
  const recipes = await db.any(`INSERT INTO recipes (title, directions, recipe_type)
    SELECT 'Ranked dish ' || rank, 'Cook.', 'official' FROM generate_series(1, 40) rank
    RETURNING recipe_id`);
  const legacy = await db.one(`INSERT INTO recipes (title, directions, recipe_type)
    VALUES ('Legacy five-star dish', 'Cook.', 'official') RETURNING recipe_id`);
  await db.none('INSERT INTO ratings (recipe_id, user_id, rating) VALUES ($1, 1, 5)', [legacy.recipe_id]);
  for (const [index, recipe] of recipes.entries()) {
    await db.none(`INSERT INTO ratings (recipe_id, user_id, rating, sentiment, rank_position, score)
      VALUES ($1, 1, 4, 'like', $2, $3)`, [recipe.recipe_id, index + 1, scoreFor('like', index + 1, 40)]);
  }
  assert.equal(scoreFor('like', 4, 40), scoreFor('like', 5, 40));
  const alice = await site.client(1);
  for (const url of ['/my-recipes?view=rated&sort=rating', '/profile/alice?view=rated&sort=rating']) {
    const html = await (await alice.request(url)).text();
    assert.match(html, /Legacy five-star dish[\s\S]*Ranked dish 4<\/a>[\s\S]*Ranked dish 5<\/a>/, url);
  }
});

test('a failed rating save leaves the comparison available to retry', async () => {
  const alice = await site.client(1);
  await alice.request('/recipes/4/rate', { _csrf: alice.token, sentiment: 'like' });
  const start = await alice.request('/recipes/5/rate', { _csrf: alice.token, sentiment: 'like' });
  const location = start.headers.get('location');
  const question = await readQuestion(await alice.request(location));
  const answer = () => submitAnswer(alice, question, 'better');
  await db.none('ALTER TABLE ratings ADD CONSTRAINT block_test_save CHECK (recipe_id <> 5)');
  try {
    assert.equal((await answer()).status, 500);
  } finally {
    await db.none('ALTER TABLE ratings DROP CONSTRAINT block_test_save');
  }
  assert.equal((await alice.request(location)).status, 200);
  assert.equal((await answer()).headers.get('location'), '/recipes/5#rating');
  assert.deepEqual((await myRatings()).map(row => row.recipe_id), [5, 4]);
});

test('a comparison refreshes when another tab reorders its existing recipes', async () => {
  await db.none(`INSERT INTO ratings (recipe_id, user_id, rating, sentiment, rank_position, score)
    VALUES (2, 1, 5, 'like', 1, 9.5), (3, 1, 4, 'like', 2, 8.5), (4, 1, 4, 'like', 3, 7.5)`);
  const alice = await site.client(1);
  const start = id => alice.request(`/recipes/${id}/rate`, { _csrf: alice.token, sentiment: 'like' });
  const originalUrl = (await start(5)).headers.get('location');
  const firstQuestion = await readQuestion(await alice.request(originalUrl));
  assert.match(firstQuestion.html, /Rated before[\s\S]*Official rice/);
  await submitAnswer(alice, firstQuestion, 'better');
  const stale = await readQuestion(await alice.request(originalUrl));
  assert.match(stale.html, /Rated before[\s\S]*Lemon pasta/);

  const rerateUrl = (await start(3)).headers.get('location');
  assert.equal((await answerComparison(alice, rerateUrl, 'better')).headers.get('location'), rerateUrl);
  assert.equal((await answerComparison(alice, rerateUrl, 'better')).headers.get('location'), '/recipes/3#rating');
  assert.deepEqual((await myRatings()).map(row => row.recipe_id), [3, 2, 4]);

  assert.equal((await submitAnswer(alice, stale, 'worse')).headers.get('location'), originalUrl);
  assert.deepEqual((await myRatings()).map(row => row.recipe_id), [3, 2, 4]);
  const refreshed = await readQuestion(await alice.request(originalUrl));
  assert.notEqual(refreshed.step, stale.step);
  assert.match(refreshed.html, /Your comparison list changed/);
  assert.equal((await submitAnswer(alice, refreshed, 'worse')).headers.get('location'), originalUrl);
  assert.equal((await answerComparison(alice, originalUrl, 'better')).headers.get('location'), '/recipes/5#rating');
  assert.deepEqual((await myRatings()).map(row => row.recipe_id), [3, 2, 5, 4]);
});

test('a comparison refreshes when another recipe is concurrently inserted into the same sentiment group', async () => {
  const alice = await site.client(1);
  await alice.request('/recipes/4/rate', { _csrf: alice.token, sentiment: 'like' });
  const originalUrl = (await alice.request('/recipes/5/rate', { _csrf: alice.token, sentiment: 'like' })).headers.get('location');
  const ratePage = await alice.request(originalUrl);
  const firstQuestion = await readQuestion(ratePage);
  assert.match(firstQuestion.html, /<title>Rate Recipe · PlateShare<\/title>/);

  // Concurrently rate recipe 3 in the same 'like' group before answering recipe 5's comparison.
  const concurrentUrl = (await alice.request('/recipes/3/rate', { _csrf: alice.token, sentiment: 'like' })).headers.get('location');
  await answerComparison(alice, concurrentUrl, 'better'); // [3, 4]

  const afterAnswer = await submitAnswer(alice, firstQuestion, 'worse');
  assert.equal(afterAnswer.headers.get('location'), originalUrl);
  const refreshed = await readQuestion(await alice.request(originalUrl));
  assert.match(refreshed.html, /Your comparison list changed/);
  assert.notEqual(refreshed.step, firstQuestion.step);

  // Answer against the refreshed list [3, 4] -> better than both -> [5, 3, 4].
  let stepRes = await submitAnswer(alice, refreshed, 'better');
  while (stepRes.headers.get('location') === originalUrl) {
    stepRes = await answerComparison(alice, originalUrl, 'better');
  }
  assert.equal(stepRes.headers.get('location'), '/recipes/5#rating');
  assert.deepEqual((await myRatings()).map(r => [r.recipe_id, r.score]), [[5, 9.5], [3, 8.5], [4, 7.5]]);
});

test('starting a new comparison prunes expired comparisons for the current user only', async () => {
  const alice = await site.client(1);
  const bob = await site.client(2);
  await alice.request('/recipes/4/rate', { _csrf: alice.token, sentiment: 'like' });
  await bob.request('/recipes/4/rate', { _csrf: bob.token, sentiment: 'like' });
  await alice.request('/recipes/5/rate', { _csrf: alice.token, sentiment: 'like' });
  await bob.request('/recipes/5/rate', { _csrf: bob.token, sentiment: 'like' });

  await db.none("UPDATE rating_comparisons SET expires_at = NOW() - INTERVAL '1 minute' WHERE user_id = 1");
  await alice.request('/recipes/3/rate', { _csrf: alice.token, sentiment: 'like' });

  const aliceRows = await db.any('SELECT comparison_id, expires_at > NOW() AS active FROM rating_comparisons WHERE user_id = 1');
  assert.equal(aliceRows.length, 1);
  assert.equal(aliceRows[0].active, true);
  const bobRows = await db.any('SELECT comparison_id FROM rating_comparisons WHERE user_id = 2');
  assert.equal(bobRows.length, 1);
});
