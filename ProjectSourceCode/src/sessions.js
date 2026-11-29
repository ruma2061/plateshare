const { Store } = require('express-session');

const sessionLifetime = 7 * 24 * 60 * 60 * 1000;

class PostgresSessionStore extends Store {
  constructor(db) {
    super();
    this.db = db;
  }

  get(sid, callback) {
    this.db.oneOrNone('SELECT data FROM app_sessions WHERE sid = $1 AND expires_at > NOW()', [sid])
      .then(row => callback(null, row?.data), callback);
  }

  set(sid, data, callback) {
    this.db.none(`INSERT INTO app_sessions (sid, data, expires_at) VALUES ($1, $2:json, $3)
      ON CONFLICT (sid) DO UPDATE SET data = EXCLUDED.data, expires_at = EXCLUDED.expires_at`,
    [sid, data, data.cookie.expires]).then(() => callback(), callback);
  }

  destroy(sid, callback) {
    this.db.none('DELETE FROM app_sessions WHERE sid = $1', [sid])
      .then(() => callback(), callback);
  }
}

async function pruneExpiredSessionData(db) {
  await db.none('DELETE FROM app_sessions WHERE expires_at <= NOW()');
  await db.none('DELETE FROM rating_comparisons WHERE expires_at <= NOW()');
}

module.exports = { PostgresSessionStore, sessionLifetime, pruneExpiredSessionData };
