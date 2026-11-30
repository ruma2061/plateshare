const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { randomBytes, randomUUID } = require('node:crypto');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const path = require('node:path');
const bcrypt = require('bcryptjs');
const sharp = require('sharp');
const pgp = require('pg-promise')();

if (process.env.NODE_ENV !== 'test' || !process.env.POSTGRES_DB?.endsWith('_test')) {
  throw new Error('Tests must use an isolated test database');
}

const db = pgp({
  host: process.env.POSTGRES_HOST,
  port: Number(process.env.POSTGRES_PORT || 5432),
  database: process.env.POSTGRES_DB,
  user: process.env.POSTGRES_USER,
  password: process.env.POSTGRES_PASSWORD,
  application_name: 'plateshare-replica-tests',
});

async function startReplica(children) {
  const child = spawn(process.execPath, [path.join(__dirname, '../src/index.js')], {
    env: { ...process.env, PORT: '0', SESSION_SECRET: 'isolated-replica-tests-only' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(child);
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  const port = await new Promise((resolve, reject) => {
    let stdout = '';
    child.stdout.setEncoding('utf8').on('data', chunk => {
      stdout += chunk;
      const address = stdout.match(/Server is listening on port (\d+)/);
      if (address) resolve(address[1]);
    });
    child.once('error', reject);
    child.once('exit', code => reject(new Error(`Replica stopped (${code}) ${stderr}`)));
  });
  return (route, cookie, body) => fetch(`http://127.0.0.1:${port}${route}`, {
    method: body ? 'POST' : 'GET', redirect: 'manual', headers: cookie ? { cookie } : {}, body,
  });
}

describe('Native PostgreSQL across app processes', () => {
  const children = [];
  const userIds = [];
  const ingredientIds = [];
  const password = 'replica-test-user-password';

  async function addUsers(roles, privateAuthor = false) {
    const suffix = randomBytes(5).toString('hex');
    const hash = await bcrypt.hash(password, 4);
    const users = await Promise.all(roles.map(role => db.one(
      `INSERT INTO users (username, password_hash, is_private) VALUES ($1, $2, $3) RETURNING user_id, username`,
      [`${role}_${suffix}`, hash, privateAuthor && role === 'author'])));
    userIds.push(...users.map(user => user.user_id));
    return users;
  }

  async function login(replica, user) {
    const response = await replica('/login', null, new URLSearchParams({ username: user.username, password }));
    assert.equal(response.status, 302);
    return response.headers.get('set-cookie').split(';')[0];
  }

  async function csrf(replica, cookie) {
    const editor = await replica('/recipes/new', cookie);
    assert.equal(editor.status, 200);
    const token = (await editor.text()).match(/name="_csrf" value="([a-f0-9]+)"/)?.[1];
    assert.ok(token);
    return token;
  }

  after(async () => {
    try {
      await Promise.all(children.filter(child => child.exitCode === null && child.signalCode === null).map(async child => {
        const exited = once(child, 'exit');
        child.kill();
        await exited;
      }));
      if (userIds.length) {
        await db.none('DELETE FROM recipes WHERE user_id = ANY($1::int[])', [userIds]);
        await db.none('DELETE FROM users WHERE user_id = ANY($1::int[])', [userIds]);
      }
      if (ingredientIds.length) await db.none('DELETE FROM ingredients WHERE ingredient_id = ANY($1::int[])', [ingredientIds]);
    } finally {
      await db.$pool.end();
    }
  });

  it('shares a session and authorizes a private photo for only the author and approved follower', async () => {
    const [author, follower, pending] = await addUsers(['author', 'follower', 'pending'], true);
    await db.none('INSERT INTO follows (follower_id, following_id) VALUES ($1, $2)', [follower.user_id, author.user_id]);
    await db.none('INSERT INTO follow_requests (requester_id, recipient_id) VALUES ($1, $2)', [pending.user_id, author.user_id]);

    const first = await startReplica(children);
    const authorCookie = await login(first, author);
    const second = await startReplica(children);
    const token = await csrf(second, authorCookie);

    const form = new FormData();
    for (const [name, value] of Object.entries({ _csrf: token, title: 'Replica soup', directions: 'Simmer.', ingredients: 'Rice' })) {
      form.set(name, value);
    }
    const image = await sharp({ create: { width: 80, height: 60, channels: 3, background: '#c76' } }).png().toBuffer();
    form.set('recipe_photo', new Blob([image], { type: 'image/png' }), 'dish.png');
    const posted = await first('/recipes/new', authorCookie, form);
    assert.equal(posted.status, 303);
    const photoPath = `${posted.headers.get('location').split('#')[0]}/photo`;

    const authorPhoto = await second(photoPath, authorCookie);
    assert.equal(authorPhoto.status, 200);
    assert.equal(authorPhoto.headers.get('content-type'), 'image/jpeg');
    assert.equal(authorPhoto.headers.get('cache-control'), 'private, no-store');
    const bytes = Buffer.from(await authorPhoto.arrayBuffer());
    assert.equal((await sharp(bytes).metadata()).format, 'jpeg');

    const followerPhoto = await first(photoPath, await login(second, follower));
    assert.equal(followerPhoto.status, 200);
    assert.deepEqual(Buffer.from(await followerPhoto.arrayBuffer()), bytes);
    assert.equal((await second(photoPath, await login(first, pending))).status, 404);
    assert.equal((await second(photoPath)).headers.get('location'), '/login');

    const logout = await second('/logout', authorCookie, new URLSearchParams({ _csrf: token }));
    assert.equal(logout.status, 303);
    assert.equal((await first(photoPath, authorCookie)).headers.get('location'), '/login');
  });

  it('rechecks shopping access after a concurrent recipe edit releases its lock', async () => {
    const [author, viewer] = await addUsers(['author', 'viewer']);
    const { recipe_id: recipeId } = await db.one(`INSERT INTO recipes (title, directions, user_id)
      VALUES ('Recipe privacy race', 'Cook.', $1) RETURNING recipe_id`, [author.user_id]);
    const { ingredient_id: ingredientId } = await db.one(`INSERT INTO ingredients (name) VALUES ($1) RETURNING ingredient_id`,
      [`Private ingredient ${randomBytes(5).toString('hex')}`]);
    ingredientIds.push(ingredientId);
    const replica = await startReplica(children);
    const cookie = await login(replica, viewer);
    const body = new URLSearchParams({ _csrf: await csrf(replica, cookie), requestId: randomUUID(), source: 'cook' });

    let pending;
    await db.tx(async editing => {
      await editing.none(`UPDATE recipes SET directions = 'New directions.' WHERE recipe_id = $1`, [recipeId]);
      await editing.none('INSERT INTO recipe_ingredients (recipe_id, ingredient_id) VALUES ($1, $2)', [recipeId, ingredientId]);
      pending = replica(`/recipes/${recipeId}/shopping-list`, cookie, body);
      const deadline = Date.now() + 3000;
      let waiting = false;
      while (!waiting && Date.now() < deadline) {
        const state = await db.one(`SELECT EXISTS (SELECT 1 FROM pg_stat_activity
          WHERE wait_event_type = 'Lock' AND query LIKE '%FROM recipes%FOR SHARE%' AND pid <> pg_backend_pid()) AS waiting`);
        waiting = state.waiting;
        if (!waiting) await delay(25);
      }
      assert.ok(waiting, 'Shopping request waited for the recipe edit');
      await db.none('UPDATE users SET is_private = TRUE WHERE user_id = $1', [author.user_id]);
    });
    assert.equal((await pending).status, 404);
    assert.equal((await db.one('SELECT count(*)::int AS count FROM shopping_list_items WHERE user_id = $1', [viewer.user_id])).count, 0);
  });
});
