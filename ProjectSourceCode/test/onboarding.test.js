const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { createDatabase } = require('./helpers/database');
const { createSite } = require('./helpers/site');

let db, site;
before(async () => { db = await createDatabase(); site = await createSite(db); });
after(async () => { await site?.close(); await db?.engine.close(); });
beforeEach(async () => {
  await db.engine.exec(`
    TRUNCATE users, recipes, ratings, saved_recipes, ingredients RESTART IDENTITY CASCADE;
    INSERT INTO users (username, password_hash, onboarding_completed)
      VALUES ('new_cook', 'hash', FALSE), ('private_cook', 'hash', TRUE), ('existing_cook', 'hash', TRUE);
    UPDATE users SET is_private = TRUE WHERE user_id = 2;
    INSERT INTO recipes (title, directions, recipe_type)
      VALUES ('Onboarding rice', 'Cook it.', 'official');
    INSERT INTO recipes (title, directions, recipe_type, user_id)
      VALUES ('Private curry', 'Cook curry.', 'user', 2);
  `);
});
const saveProfile = (client, changes = {}) => client.request('/onboarding/profile', {
  _csrf: client.token, display_name: 'New Cook', bio: 'I love cooking',
  avatar_url: '', is_private: 'false', ...changes,
});

test('unfinished users enter onboarding, existing users bypass it', async () => {
  const newcomer = await site.client(1);
  const existing = await site.client(3);
  assert.equal((await newcomer.request('/profile')).headers.get('location'), '/onboarding');
  assert.equal((await newcomer.request('/onboarding')).headers.get('location'), '/onboarding/profile');
  assert.equal((await existing.request('/profile')).headers.get('location'), '/profile/existing_cook');
  assert.equal((await existing.request('/onboarding')).headers.get('location'), '/recipes');
  assert.match(await (await newcomer.request('/onboarding/profile')).text(), /Step 1 of 3/);
});

test('profile setup validates inputs and saves details and privacy', async () => {
  const newcomer = await site.client(1);
  assert.equal((await saveProfile(newcomer, { avatar_url: 'javascript:alert(1)' })).status, 400);
  assert.equal((await saveProfile(newcomer, { _csrf: '' })).status, 403);
  const result = await saveProfile(newcomer, { is_private: 'true' });
  assert.equal(result.status, 303);
  assert.equal(result.headers.get('location'), '/onboarding/friends');
  const saved = await db.one('SELECT display_name, bio, is_private, onboarding_completed FROM users WHERE user_id = 1');
  assert.equal(saved.display_name, 'New Cook');
  assert.equal(saved.bio, 'I love cooking');
  assert.equal(saved.is_private, true);
  assert.equal(saved.onboarding_completed, false);
});

test('private follow requests remain private until approved, including Discover', async () => {
  const newcomer = await site.client(1);
  const initialDiscover = await (await newcomer.request('/recipes')).text();
  assert.doesNotMatch(initialDiscover, /Private curry/);
  const follow = await newcomer.request('/follow/2', {
    _csrf: newcomer.token, returnTo: '/onboarding/friends',
  });
  assert.equal(follow.status, 303);
  assert.equal(follow.headers.get('location'), '/onboarding/friends');
  assert.equal((await db.one(`SELECT COUNT(*)::int AS total FROM follow_requests
    WHERE requester_id = 1 AND recipient_id = 2`)).total, 1);
  assert.doesNotMatch(await (await newcomer.request('/recipes')).text(), /Private curry/);
  await db.none('INSERT INTO follows (follower_id, following_id) VALUES (1, 2)');
  assert.match(await (await newcomer.request('/recipes')).text(), /Private curry/);
  assert.match(await (await newcomer.request('/onboarding/taste')).text(), /Private curry/);
  await db.none('DELETE FROM follows WHERE follower_id = 1 AND following_id = 2');
  assert.doesNotMatch(await (await newcomer.request('/recipes')).text(), /Private curry/);
});

test('thumb rating during onboarding uses current scoring and returns to taste page', async () => {
  const newcomer = await site.client(1);
  const rating = await newcomer.request('/recipes/1/rate', {
    _csrf: newcomer.token, sentiment: 'like', returnTo: '/onboarding/taste',
  });
  assert.equal(rating.status, 303);
  assert.equal(rating.headers.get('location'), '/onboarding/taste');
  assert.equal((await db.one(`SELECT score::float AS score FROM ratings WHERE user_id = 1 AND recipe_id = 1`)).score, 8.5);
});

test('back from a rating comparison returns to the page that started it', async () => {
  await db.none("INSERT INTO recipes (title, directions, recipe_type) VALUES ('Apple pie', 'Bake it.', 'official')");
  await db.none(`INSERT INTO ratings (user_id, recipe_id, rating, sentiment, rank_position, score)
    VALUES (1, 1, 4, 'like', 1, 8.5)`);
  const newcomer = await site.client(1);
  for (const [returnTo, backLink] of [
    ['/onboarding/taste', 'href="/onboarding/taste"'], ['', 'href="/recipes/3"'],
  ]) {
    const started = await newcomer.request('/recipes/3/rate', {
      _csrf: newcomer.token, sentiment: 'like', returnTo,
    });
    assert.equal(started.status, 303);
    const comparison = await newcomer.request(started.headers.get('location'));
    assert.equal(comparison.status, 200);
    assert.ok((await comparison.text()).includes(`class="recipe-title-link" ${backLink}`));
  }
});

test('registration marks new accounts unfinished without changing existing accounts', async () => {
  const guest = await site.client();
  const response = await guest.request('/register', {
    username: 'brand_new_cook', password: 'password12345',
  });
  assert.equal(response.status, 302);
  const registered = await db.one(
    'SELECT onboarding_completed FROM users WHERE username = $1', ['brand_new_cook']);
  assert.equal(registered.onboarding_completed, false);
  const existing = await db.one('SELECT onboarding_completed FROM users WHERE user_id = 3');
  assert.equal(existing.onboarding_completed, true);
});

test('finish and skip set a single completion flag, never requiring onboarding again', async () => {
  const newcomer = await site.client(1);
  assert.equal((await newcomer.request('/onboarding/complete', { _csrf: '' })).status, 403);
  const done = await newcomer.request('/onboarding/complete', { _csrf: newcomer.token });
  assert.equal(done.status, 303);
  assert.equal(done.headers.get('location'), '/discover');
  assert.equal((await db.one('SELECT onboarding_completed FROM users WHERE user_id = 1')).onboarding_completed, true);
  assert.equal((await newcomer.request('/profile')).headers.get('location'), '/profile/new_cook');
});

test('switching back to public during onboarding accepts pending followers', async () => {
  const newcomer = await site.client(1);
  const follower = await site.client(3);
  await saveProfile(newcomer, { is_private: 'true' });
  await follower.request('/follow/1', { _csrf: follower.token });
  const pending = () => db.any('SELECT requester_id FROM follow_requests WHERE recipient_id = 1');
  assert.deepEqual(await pending(), [{ requester_id: 3 }]);
  assert.equal((await saveProfile(newcomer)).status, 303);
  assert.deepEqual(await pending(), []);
  assert.deepEqual(await db.any('SELECT follower_id FROM follows WHERE following_id = 1'), [{ follower_id: 3 }]);
});

test('returning to onboarding keeps a profile photo uploaded through settings', async () => {
  const avatar = 'data:image/jpeg;base64,ZmFrZQ==';
  await db.none('UPDATE users SET avatar_url = $1 WHERE user_id = 1', [avatar]);
  const newcomer = await site.client(1);
  const profilePage = await newcomer.request('/onboarding/profile');
  assert.equal(profilePage.status, 200);
  assert.match(await profilePage.text(), /id="avatar_url"[^>]*value=""/);
  assert.equal((await saveProfile(newcomer)).status, 303);
  assert.equal((await db.one('SELECT avatar_url FROM users WHERE user_id = 1')).avatar_url, avatar);
});

test('onboarding rejects loopback, private IP, HTTP, and credentialed avatar URLs while allowing uppercase HTTPS', async () => {
  const newcomer = await site.client(1);
  for (const badUrl of [
    'https://127.0.0.1/avatar.jpg',
    'https://localhost/avatar.jpg',
    'https://10.0.0.5/avatar.jpg',
    'https://192.168.1.10/avatar.jpg',
    'https://[::1]/avatar.jpg',
    'https://user:pass@example.com/avatar.jpg',
    'http://example.com/avatar.jpg',
  ]) {
    const response = await saveProfile(newcomer, { avatar_url: badUrl });
    assert.equal(response.status, 400, `${badUrl} should be rejected`);
  }

  const valid = await saveProfile(newcomer, { avatar_url: 'HTTPS://example.com/onboarding.jpg' });
  assert.equal(valid.status, 303);
  assert.equal(
    (await db.one('SELECT avatar_url FROM users WHERE user_id = 1')).avatar_url,
    'HTTPS://example.com/onboarding.jpg'
  );
});

test('onboarding friends continue advances incomplete users and bypasses completed users', async () => {
  const newcomer = await site.client(1);
  const existing = await site.client(3);
  const next = await newcomer.request('/onboarding/friends/continue', { _csrf: newcomer.token });
  assert.equal(next.status, 303);
  assert.equal(next.headers.get('location'), '/onboarding/taste');
  const completed = await existing.request('/onboarding/friends/continue', { _csrf: existing.token });
  assert.equal(completed.status, 303);
  assert.equal(completed.headers.get('location'), '/recipes');
});
