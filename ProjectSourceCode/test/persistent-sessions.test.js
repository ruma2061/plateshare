const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const { createApp } = require('../src/app');
const { PostgresSessionStore } = require('../src/sessions');
const { createDatabase } = require('./helpers/database');

let db;
const username = 'persistent_cook';
const password = 'persistent-session-test-password';

before(async () => {
  db = await createDatabase();
  await db.none('INSERT INTO users (username, password_hash) VALUES ($1, $2)',
    [username, await bcrypt.hash(password, 4)]);
  await db.none(`INSERT INTO recipes (title, directions, recipe_type) VALUES
    ('Official rice', 'Boil rice.', 'official'), ('Tacos', 'Fold.', 'official')`);
});

after(async () => { await db?.engine.close(); });

async function startReplica(t, { trustProxy = false } = {}) {
  const app = createApp(db, {
    sessionSecret: 'replicas-share-this-test-secret',
    sessionStore: new PostgresSessionStore(db),
    secureCookies: true,
    trustProxy,
  });
  const server = await new Promise(resolve => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  const close = async () => {
    if (!server.listening) return;
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  };
  t.after(close);
  return {
    close,
    request: (path, { cookie = '', body } = {}) => fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      redirect: 'manual',
      headers: {
        cookie, 'X-Forwarded-Proto': 'https',
        ...(body === undefined ? {} : { 'Content-Type': 'application/x-www-form-urlencoded' }),
      },
      body: body === undefined ? undefined : new URLSearchParams(body),
    }),
  };
}

const cookieFrom = response => response.headers.get('set-cookie')?.split(';')[0];

async function csrfFrom(response) {
  assert.equal(response.status, 200);
  const token = (await response.text()).match(/name="_csrf" value="([a-f0-9]+)"/)?.[1];
  assert.ok(token);
  return token;
}

test('login and a pending rating survive an app restart', async t => {
  const first = await startReplica(t, { trustProxy: 'loopback' });
  const login = await first.request('/login', { body: { username, password } });
  assert.equal(login.status, 302);
  assert.match(login.headers.get('set-cookie'), /; Secure(?:;|$)/i);
  assert.match(login.headers.get('set-cookie'), /; HttpOnly(?:;|$)/i);
  assert.match(login.headers.get('set-cookie'), /; SameSite=Lax(?:;|$)/i);
  const cookie = cookieFrom(login);

  const second = await startReplica(t, { trustProxy: 'loopback' });
  const pages = await Promise.all([
    first.request('/recipes/1', { cookie }),
    second.request('/recipes/1', { cookie }),
  ]);
  const tokens = await Promise.all(pages.map(csrfFrom));
  assert.equal(tokens[0], tokens[1]);
  const _csrf = tokens[0];
  await first.request('/recipes/1/rate', { cookie, body: { _csrf, sentiment: 'like' } });
  const start = await first.request('/recipes/2/rate', { cookie, body: { _csrf, sentiment: 'like' } });
  const location = start.headers.get('location');
  assert.match(location, /^\/recipes\/2\/rate\?comparison=/);
  await first.close();

  const question = await second.request(location, { cookie });
  assert.equal(question.status, 200);
  const html = await question.text();
  assert.match(html, /Which was better/);
  const action = html.match(/action="([^"]+\/rate\/answer[^"]*)"/)[1];
  const step = html.match(/name="step" value="([^"]+)"/)[1];
  const answer = await second.request(action, { cookie, body: { _csrf, answer: 'better', step } });
  assert.equal(answer.headers.get('location'), '/recipes/2#rating');
});

test('regeneration and logout invalidate cookies on other app instances', async t => {
  const first = await startReplica(t, { trustProxy: 'loopback' });
  const second = await startReplica(t, { trustProxy: 'loopback' });
  const initialCookie = cookieFrom(await first.request('/login', { body: { username, password } }));
  const initialCsrf = await csrfFrom(await first.request('/recipes/1', { cookie: initialCookie }));
  const cookie = cookieFrom(await second.request('/login', { cookie: initialCookie, body: { username, password } }));
  assert.ok(cookie);
  assert.notEqual(cookie, initialCookie);
  const oldSession = await first.request('/profile', { cookie: initialCookie });
  assert.equal(oldSession.headers.get('location'), '/login');

  const _csrf = await csrfFrom(await first.request('/recipes/1', { cookie }));
  assert.notEqual(_csrf, initialCsrf);
  assert.equal((await second.request('/logout', { cookie, body: { _csrf: initialCsrf } })).status, 403);
  assert.equal((await second.request('/logout', { cookie, body: { _csrf } })).status, 303);
  const loggedOut = await first.request('/profile', { cookie });
  assert.equal(loggedOut.headers.get('location'), '/login');
});

test('an expired cookie cannot access a replica', async t => {
  const first = await startReplica(t, { trustProxy: 'loopback' });
  const cookie = cookieFrom(await first.request('/login', { body: { username, password } }));
  assert.ok(cookie);
  const signed = decodeURIComponent(cookie.split('=')[1]);
  const sid = signed.slice(2, signed.lastIndexOf('.'));
  await db.none("UPDATE app_sessions SET expires_at = NOW() - INTERVAL '1 second' WHERE sid = $1", [sid]);

  const second = await startReplica(t, { trustProxy: 'loopback' });
  const expired = await second.request('/profile', { cookie });
  assert.equal(expired.headers.get('location'), '/login');
});

test('an untrusted peer cannot get a secure session cookie using a forwarded header', async t => {
  const replica = await startReplica(t);
  const response = await replica.request('/login', { body: { username, password } });
  assert.equal(response.status, 302);
  assert.equal(response.headers.get('set-cookie'), null);
});

test('PostgresSessionStore.touch extends session expiry and guards missing cookie.expires', async () => {
  const store = new PostgresSessionStore(db);
  const sid = 'touch-test-sid';
  const initialExpiry = new Date(Date.now() + 60_000);
  const extendedExpiry = new Date(Date.now() + 3_600_000);

  await new Promise((resolve, reject) => store.set(sid, { cookie: { expires: initialExpiry } }, err => (err ? reject(err) : resolve())));
  await new Promise((resolve, reject) => store.touch(sid, { cookie: { expires: extendedExpiry } }, err => (err ? reject(err) : resolve())));

  const row = await db.one('SELECT expires_at FROM app_sessions WHERE sid = $1', [sid]);
  assert.ok(new Date(row.expires_at).getTime() >= extendedExpiry.getTime() - 1000);

  await new Promise((resolve, reject) => store.set('null-expiry-sid', { cookie: { expires: null } }, err => (err ? reject(err) : resolve())));
  const fallbackRow = await db.one('SELECT expires_at FROM app_sessions WHERE sid = $1', ['null-expiry-sid']);
  assert.ok(new Date(fallbackRow.expires_at).getTime() > Date.now() + 6 * 24 * 60 * 60 * 1000);

  await db.none('DELETE FROM app_sessions WHERE sid IN ($1, $2)', [sid, 'null-expiry-sid']);
});
