const { Store } = require('express-session');

const sessionLifetime = 7 * 24 * 60 * 60 * 1000;

function resolveExpiry(data) {
  const raw = data?.cookie?.expires;
  if (raw) {
    const date = raw instanceof Date ? raw : new Date(raw);
    if (!Number.isNaN(date.getTime())) return date;
  }
  return new Date(Date.now() + sessionLifetime);
}

class PostgresSessionStore extends Store {
  constructor(db) {
    super();
    this.db = db;
  }

  get(sid, callback) {
    const done = typeof callback === 'function' ? callback : () => {};
    this.db.oneOrNone('SELECT data FROM app_sessions WHERE sid = $1 AND expires_at > NOW()', [sid])
      .then(row => done(null, row?.data), done);
  }

  set(sid, data, callback) {
    const done = typeof callback === 'function' ? callback : () => {};
    this.db.none(
      `INSERT INTO app_sessions (sid, data, expires_at) VALUES ($1, $2:json, $3)
       ON CONFLICT (sid) DO UPDATE SET data = EXCLUDED.data, expires_at = EXCLUDED.expires_at`,
      [sid, data, resolveExpiry(data)]
    ).then(() => done(), done);
  }

  touch(sid, data, callback) {
    const done = typeof callback === 'function' ? callback : () => {};
    this.db.none('UPDATE app_sessions SET expires_at = $2 WHERE sid = $1', [sid, resolveExpiry(data)])
      .then(() => done(), done);
  }

  destroy(sid, callback) {
    const done = typeof callback === 'function' ? callback : () => {};
    this.db.none('DELETE FROM app_sessions WHERE sid = $1', [sid])
      .then(() => done(), done);
  }
}

async function pruneExpiredSessionData(db) {
  await db.none('DELETE FROM app_sessions WHERE expires_at <= NOW()');
  await db.none('DELETE FROM rating_comparisons WHERE expires_at <= NOW()');
}

module.exports = { PostgresSessionStore, sessionLifetime, pruneExpiredSessionData };
