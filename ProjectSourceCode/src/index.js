const pgp = require('pg-promise')();
const { createApp } = require('./app');
const { PostgresSessionStore, pruneExpiredSessionData } = require('./sessions');

const db = pgp({
  host: process.env.POSTGRES_HOST || 'db',
  port: Number(process.env.POSTGRES_PORT || 5432),
  database: process.env.POSTGRES_DB,
  user: process.env.POSTGRES_USER,
  password: process.env.POSTGRES_PASSWORD,
});

async function start() {
  if (!process.env.SESSION_SECRET) throw new Error('Set SESSION_SECRET before starting PlateShare.');
  await pruneExpiredSessionData(db);
  const app = createApp(db, {
    sessionStore: new PostgresSessionStore(db),
    secureCookies: process.env.NODE_ENV === 'production',
    trustProxy: process.env.SESSION_TRUST_PROXY || false,
  });
  const port = Number(process.env.PORT || 3000);
  const server = app.listen(port, () => console.log(`Server is listening on port ${server.address().port}`));
  setInterval(() => {
    pruneExpiredSessionData(db).catch(error => console.error('Session cleanup failed:', error.message));
  }, 60 * 60 * 1000).unref();
}

start().catch(error => {
  console.error('Server startup failed:', error.message);
  pgp.end();
  process.exitCode = 1;
});
