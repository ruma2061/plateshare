const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, writeFile, rm } = require('node:fs/promises');
const { PassThrough } = require('node:stream');
const os = require('node:os');
const path = require('node:path');
const bcrypt = require('bcryptjs');
const { createApp } = require('../src/app');
const { createDatabase } = require('./helpers/database');
const { createSite } = require('./helpers/site');
const { POSITIVE_INT32_MAX, parsePositiveInt32, wantsJson } = require('../src/lib/http');
const { isSafeExternalHttpsUrl, safeAvatarUrl } = require('../src/lib/urls');
const { PostgresSessionStore } = require('../src/sessions');
const { checkSameOrigin, createCsrfToken } = require('../src/middleware/csrf');
const { createAuthRateLimiter, CSP_HEADER } = require('../src/middleware/security');
const { createImageUpload, PHOTO_ERROR } = require('../src/photos');
const { runMigrations } = require('../src/db/migrate');
const { DUMMY_BCRYPT_HASH } = require('../src/routes/auth');
const { validateConfig } = require('../src/index');
const validateRegistration = require('../src/validateRegistration');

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
  await db.engine.exec(`TRUNCATE users, recipes, app_sessions RESTART IDENTITY CASCADE;
    INSERT INTO users (username, password_hash) VALUES
      ('alice', '${await bcrypt.hash('password123', 4)}');
    INSERT INTO recipes (user_id, title, directions) VALUES (1, 'Soup', 'Simmer');`);
});

test('parsePositiveInt32 accepts valid 32-bit positive integers and rejects invalid or overflowing values', () => {
  assert.equal(parsePositiveInt32('1'), 1);
  assert.equal(parsePositiveInt32(String(POSITIVE_INT32_MAX)), POSITIVE_INT32_MAX);
  assert.equal(parsePositiveInt32(42), 42);
  for (const bad of ['0', '-1', '01', '1oops', '2147483648', '9999999999999', '', ' 1', null, undefined, 0, -5, 1.5, 2147483648, ['1']]) {
    assert.equal(parsePositiveInt32(bad), null, `Expected null for ${JSON.stringify(bad)}`);
  }
});

test('isSafeExternalHttpsUrl and safeAvatarUrl enforce public HTTPS and block localhost/private IPs', () => {
  assert.equal(isSafeExternalHttpsUrl('  HTTPS://Example.COM/photo.jpg  '), 'HTTPS://Example.COM/photo.jpg');
  assert.equal(isSafeExternalHttpsUrl('https://8.8.8.8/image.png'), 'https://8.8.8.8/image.png');
  assert.equal(isSafeExternalHttpsUrl('https://172.32.0.1/image.png'), 'https://172.32.0.1/image.png');

  for (const unsafe of [
    'http://example.com/a.jpg',
    'javascript:alert(1)',
    'https://user:pass@example.com/a.jpg',
    'https://localhost/a.jpg',
    'https://api.localhost/a.jpg',
    'https://printer.local/a.jpg',
    'https://metadata.internal/a.jpg',
    'https://127.0.0.1/a.jpg',
    'https://0x7f000001/a.jpg',
    'https://10.0.0.1/a.jpg',
    'https://169.254.169.254/latest',
    'https://172.16.0.1/a.jpg',
    'https://172.31.255.255/a.jpg',
    'https://192.168.1.1/a.jpg',
    'https://0.0.0.0/a.jpg',
    'https://[::1]/a.jpg',
    'https://[::]/a.jpg',
    'https://[fc00::1]/a.jpg',
    'https://[fd12:3456::1]/a.jpg',
    'https://[fe80::1]/a.jpg',
    'https://[::ffff:127.0.0.1]/a.jpg',
    null,
    '',
  ]) {
    assert.equal(isSafeExternalHttpsUrl(unsafe), null, `Expected null for ${unsafe}`);
  }

  assert.equal(safeAvatarUrl('data:image/jpeg;base64,/9j/4AAQ=='), 'data:image/jpeg;base64,/9j/4AAQ==');
  assert.equal(safeAvatarUrl('data:image/svg+xml;base64,PHN2Zz4='), null);
  assert.equal(safeAvatarUrl('https://127.0.0.1/avatar.jpg'), null);
});

test('validateRegistration rejects whitespace-only passwords', () => {
  assert.equal(
    validateRegistration({ username: 'cook1', password: '        ' }),
    'Password must be at least 8 characters.'
  );
  assert.equal(
    validateRegistration({ username: 'cook1', password: '\t\n      ' }),
    'Password must be at least 8 characters.'
  );
});

test('PostgresSessionStore.touch extends expires_at and handles missing cookie.expires', async () => {
  const store = new PostgresSessionStore(db);
  const sid = 'hardening-touch-sid';
  const t1 = new Date(Date.now() + 60_000);
  const t2 = new Date(Date.now() + 7_200_000);

  await new Promise((resolve, reject) => store.set(sid, { user: { user_id: 1 }, cookie: null }, err => (err ? reject(err) : resolve())));
  const initialRow = await db.one('SELECT expires_at FROM app_sessions WHERE sid = $1', [sid]);
  assert.ok(new Date(initialRow.expires_at).getTime() > Date.now() + 6 * 24 * 60 * 60 * 1000);

  await new Promise((resolve, reject) => store.set(sid, { user: { user_id: 1 }, cookie: { expires: t1 } }, err => (err ? reject(err) : resolve())));
  await new Promise((resolve, reject) => store.touch(sid, { cookie: { expires: t2 } }, err => (err ? reject(err) : resolve())));
  const touchedRow = await db.one('SELECT expires_at FROM app_sessions WHERE sid = $1', [sid]);
  assert.ok(new Date(touchedRow.expires_at).getTime() >= t2.getTime() - 1000);

  await new Promise((resolve, reject) => store.touch(sid, {}, err => (err ? reject(err) : resolve())));
  const fallbackTouchRow = await db.one('SELECT expires_at FROM app_sessions WHERE sid = $1', [sid]);
  assert.ok(new Date(fallbackTouchRow.expires_at).getTime() > Date.now() + 6 * 24 * 60 * 60 * 1000);
});

test('checkSameOrigin middleware unit test enforces same-origin for unsafe methods', () => {
  function runCheck({ method = 'POST', headers = {}, protocol = 'http', host = 'localhost:3000' }) {
    let calledNext = false;
    let statusCode = null;
    let rendered = null;
    let jsonPayload = null;

    const req = {
      method,
      protocol,
      get(name) {
        const key = name.toLowerCase();
        if (key === 'host') return host;
        return headers[key];
      },
      accepts: () => (headers.accept === 'application/json' ? 'json' : 'html'),
      is: () => false,
    };
    const res = {
      status(code) {
        statusCode = code;
        return this;
      },
      render(view, data) {
        rendered = { view, data };
        return this;
      },
      json(data) {
        jsonPayload = data;
        return this;
      },
    };

    checkSameOrigin(req, res, () => { calledNext = true; });
    return { calledNext, statusCode, rendered, jsonPayload };
  }

  assert.equal(runCheck({ method: 'GET', headers: { 'sec-fetch-site': 'cross-site' } }).calledNext, true);
  assert.equal(runCheck({ headers: { origin: 'http://localhost:3000' } }).calledNext, true);
  assert.equal(runCheck({ headers: {} }).calledNext, true);

  assert.equal(runCheck({ headers: { 'sec-fetch-site': 'cross-site' } }).statusCode, 403);
  assert.equal(runCheck({ headers: { origin: 'null' } }).statusCode, 403);
  assert.equal(runCheck({ headers: { origin: 'https://evil.example' } }).statusCode, 403);
  const jsonDeny = runCheck({ headers: { origin: 'https://evil.example', accept: 'application/json' } });
  assert.equal(jsonDeny.statusCode, 403);
  assert.ok(jsonDeny.jsonPayload?.error);
});

test('runMigrations records applied files and rolls back failing migrations', async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'plateshare-mig-'));
  const migDb = await createDatabase({ baseOnly: true });
  try {
    await writeFile(path.join(tempDir, 'zz_001_good.sql'), 'BEGIN;\nCREATE TABLE mig_check (id INT PRIMARY KEY);\nCOMMIT;\n');
    await writeFile(path.join(tempDir, 'zz_002_bad.sql'), 'BEGIN;\nCREATE TABLE mig_should_rollback (id INT);\nSELECT * FROM nonexistent_table_xyz;\nCOMMIT;\n');

    await assert.rejects(runMigrations(migDb, { dir: tempDir }));

    const recorded = await migDb.any('SELECT filename FROM schema_migrations');
    assert.deepEqual(recorded.map(r => r.filename), ['zz_001_good.sql']);
    const rolledBack = await migDb.oneOrNone("SELECT table_name FROM information_schema.tables WHERE table_name = 'mig_should_rollback'");
    assert.equal(rolledBack, null);
  } finally {
    await migDb.engine.close();
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('validateConfig validates env vars and allows PORT=0 for ephemeral tests', () => {
  const baseEnv = {
    POSTGRES_DB: 'plateshare_test',
    POSTGRES_USER: 'plateshare',
    POSTGRES_PASSWORD: 'secret-password',
    SESSION_SECRET: 'at-least-sixteen-chars',
    PORT: '0',
    NODE_ENV: 'test',
  };
  assert.equal(validateConfig(baseEnv).port, 0);
  assert.throws(() => validateConfig({ ...baseEnv, POSTGRES_DB: '' }));
  assert.throws(() => validateConfig({ ...baseEnv, PORT: '70000' }));
  assert.throws(() => validateConfig({ ...baseEnv, SESSION_SECRET: 'too-short' }));
  assert.throws(() => validateConfig({
    ...baseEnv,
    NODE_ENV: 'production',
    SESSION_SECRET: 'replace-with-a-long-random-session-secret',
  }));
});

test('createAuthRateLimiter stays inactive under NODE_ENV=test unless enabled', () => {
  const prev = process.env.NODE_ENV;
  process.env.NODE_ENV = 'test';
  try {
    const defaultLimiter = createAuthRateLimiter({ max: 1 });
    for (let i = 0; i < 3; i += 1) {
      let passed = false;
      defaultLimiter({ ip: '1.2.3.4' }, {}, () => { passed = true; });
      assert.equal(passed, true);
    }

    const activeLimiter = createAuthRateLimiter({ enabled: true, max: 1, windowMs: 60_000 });
    let firstPassed = false;
    activeLimiter({ ip: '1.2.3.4' }, {}, () => { firstPassed = true; });
    assert.equal(firstPassed, true);

    let limitedStatus = null;
    let retryAfter = null;
    activeLimiter(
      { ip: '1.2.3.4', accepts: () => 'json', is: () => false },
      {
        set(name, val) { if (name === 'Retry-After') retryAfter = val; },
        status(code) { limitedStatus = code; return this; },
        json(body) { return body; },
      },
      () => assert.fail('Expected rate limit to block second request')
    );
    assert.equal(limitedStatus, 429);
    assert.ok(Number(retryAfter) >= 1);
  } finally {
    process.env.NODE_ENV = prev;
  }
});

test('HTTP security headers, global 404/error handler, and JSON Accept negotiation', async () => {
  const alice = await site.client(1);
  const guest = await site.client();

  // Security headers + X-Powered-By disabled
  const loginPage = await guest.request('/login');
  assert.equal(loginPage.status, 200);
  assert.equal(loginPage.headers.get('x-powered-by'), null);
  assert.equal(loginPage.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(loginPage.headers.get('x-frame-options'), 'DENY');
  assert.equal(loginPage.headers.get('referrer-policy'), 'same-origin');
  assert.equal(loginPage.headers.get('content-security-policy'), CSP_HEADER);
  assert.match(CSP_HEADER, /img-src [^;]*\bblob:/);

  // Content-Type: application/json without Accept: application/json still redirects unauthenticated requests (server.spec.js contract)
  assert.equal(wantsJson({ accepts: () => 'html', is: () => 'application/json' }), false);
  assert.equal(wantsJson({ accepts: () => 'json', is: () => false }), true);
  const unauthJsonBodyFollow = await fetch(`${site.base}/follow/1`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  assert.equal(unauthJsonBodyFollow.status, 302);
  assert.equal(unauthJsonBodyFollow.headers.get('location'), '/login');

  // 404 fallback HTML + JSON
  const html404 = await alice.request('/this-route-does-not-exist');
  assert.equal(html404.status, 404);
  assert.match(await html404.text(), /Page not found/);

  const json404 = await alice.request('/this-route-does-not-exist', undefined, { Accept: 'application/json' });
  assert.equal(json404.status, 404);
  assert.deepEqual(await json404.json(), { error: 'The page you requested could not be found.' });

  // JSON Accept 401 & 403
  const json401 = await guest.request('/profile/alice', undefined, { Accept: 'application/json' });
  assert.equal(json401.status, 401);
  assert.deepEqual(await json401.json(), { error: 'Authentication required' });

  const jsonCsrf403 = await alice.request('/logout', { _csrf: 'bad-token' }, { Accept: 'application/json' });
  assert.equal(jsonCsrf403.status, 403);
  assert.deepEqual(await jsonCsrf403.json(), { error: 'This form expired. Reload the page and try again.' });

  const crossOriginRes = await fetch(`${site.base}/login`, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      Origin: 'https://evil.example',
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({ username: 'alice', password: 'password123' }),
  });
  assert.equal(crossOriginRes.status, 403);

  // Malformed JSON -> 400 without stack trace
  const badJsonRes = await fetch(`${site.base}/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: '{"broken":',
  });
  assert.equal(badJsonRes.status, 400);
  const badJsonBody = await badJsonRes.json();
  assert.equal(badJsonBody.error, 'Malformed request body.');
  assert.equal(badJsonBody.stack, undefined);

  // Global 500 error handler hides stack traces and SQL errors
  const boomApp = createApp(db, {
    sessionSecret: 'test-only-session-secret',
    setupRoutes(appInstance) {
      appInstance.get('/test-boom', () => {
        throw new Error('SECRET_DB_DETAIL_DO_NOT_LEAK');
      });
    },
  });
  const boomServer = await new Promise(resolve => {
    const listener = boomApp.listen(0, '127.0.0.1', () => resolve(listener));
  });
  try {
    const boomBase = `http://127.0.0.1:${boomServer.address().port}`;
    const html500 = await fetch(`${boomBase}/test-boom`);
    assert.equal(html500.status, 500);
    const html500Text = await html500.text();
    assert.doesNotMatch(html500Text, /SECRET_DB_DETAIL_DO_NOT_LEAK|Stack|test-boom/);

    const json500 = await fetch(`${boomBase}/test-boom`, { headers: { Accept: 'application/json' } });
    assert.equal(json500.status, 500);
    const json500Body = await json500.json();
    assert.equal(json500Body.error, 'Something went wrong. Please try again.');
    assert.equal(json500Body.stack, undefined);
  } finally {
    boomServer.closeAllConnections();
    await new Promise(resolve => boomServer.close(resolve));
  }
});

test('createImageUpload verifies x-csrf-token early and distinguishes field limit errors from photo errors', async () => {
  const token = createCsrfToken();
  const middleware = createImageUpload({
    fieldName: 'avatar_photo',
    maxFields: 2,
    maxFieldSize: 16,
    errorProp: 'photoUploadError',
  });

  // 1. Bad x-csrf-token header fails with 403 before reading body
  const csrfReq = new PassThrough();
  csrfReq.headers = { 'x-csrf-token': 'invalid-token', 'content-type': 'multipart/form-data; boundary=----b' };
  csrfReq.session = { recipeCsrfToken: token };
  csrfReq.get = name => csrfReq.headers[name.toLowerCase()];
  csrfReq.accepts = () => 'json';
  csrfReq.is = () => false;

  const csrfOutcome = await new Promise(resolve => {
    const res = {
      statusCode: null,
      status(code) { this.statusCode = code; return this; },
      json(body) { resolve({ status: this.statusCode, body }); return this; },
    };
    middleware(csrfReq, res, () => resolve({ nextCalled: true }));
  });
  assert.equal(csrfOutcome.status, 403);

  // 2. Field size overflow sets non-photo error instead of PHOTO_ERROR
  const boundary = '----TestBoundary123';
  const fieldOverflowBody = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="display_name"\r\n\r\n${'x'.repeat(64)}\r\n--${boundary}--\r\n`
  );
  const fieldReq = new PassThrough();
  fieldReq.headers = {
    'content-type': `multipart/form-data; boundary=${boundary}`,
    'content-length': String(fieldOverflowBody.length),
  };
  fieldReq.get = name => fieldReq.headers[name.toLowerCase()];
  fieldReq.session = { recipeCsrfToken: token };

  const fieldPromise = new Promise(resolve => {
    middleware(fieldReq, {}, () => resolve(fieldReq));
  });
  fieldReq.end(fieldOverflowBody);
  const processedFieldReq = await fieldPromise;
  assert.ok(processedFieldReq.photoUploadError);
  assert.notEqual(processedFieldReq.photoUploadError, PHOTO_ERROR);
  assert.equal(processedFieldReq.avatar_photoAttempted, undefined);

  // 3. Disallowed MIME type sets PHOTO_ERROR and marks avatar_photoAttempted
  const svgBody = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="avatar_photo"; filename="x.svg"\r\nContent-Type: image/svg+xml\r\n\r\n<svg/>\r\n--${boundary}--\r\n`
  );
  const svgReq = new PassThrough();
  svgReq.headers = {
    'content-type': `multipart/form-data; boundary=${boundary}`,
    'content-length': String(svgBody.length),
  };
  svgReq.get = name => svgReq.headers[name.toLowerCase()];
  svgReq.session = { recipeCsrfToken: token };

  const svgPromise = new Promise(resolve => {
    middleware(svgReq, {}, () => resolve(svgReq));
  });
  svgReq.end(svgBody);
  const processedSvgReq = await svgPromise;
  assert.equal(processedSvgReq.photoUploadError, PHOTO_ERROR);
  assert.equal(processedSvgReq.avatar_photoAttempted, true);
});

test('POST /login returns uniform 401, executes constant-time bcrypt compare on missing users, and registration rejects whitespace passwords', async t => {
  const regWhitespace = await fetch(`${site.base}/register`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ username: 'blankpass', password: '        ' }),
  });
  assert.equal(regWhitespace.status, 400);
  assert.equal(await db.oneOrNone("SELECT user_id FROM users WHERE username = 'blankpass'"), null);

  const compareMock = t.mock.method(bcrypt, 'compare');
  const missingRes = await fetch(`${site.base}/login`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ username: 'nobody_here', password: 'password123' }),
  });
  assert.equal(missingRes.status, 401);
  assert.match(await missingRes.text(), /Incorrect username or password/);
  assert.equal(compareMock.mock.callCount(), 1);
  assert.equal(compareMock.mock.calls[0].arguments[1], DUMMY_BCRYPT_HASH);

  const wrongRes = await fetch(`${site.base}/login`, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ username: 'alice', password: 'wrong-password' }),
  });
  assert.equal(wrongRes.status, 401);
  assert.match(await wrongRes.text(), /Incorrect username or password/);
});
