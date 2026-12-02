const pgp = require('pg-promise')();
const { createApp } = require('./app');
const { runMigrations } = require('./db/migrate');
const { PostgresSessionStore, pruneExpiredSessionData } = require('./sessions');

const PLACEHOLDER_SECRETS = new Set([
  'replace-with-a-long-random-session-secret',
  'your-test-secret-here',
]);

function validateConfig(env = process.env) {
  for (const key of ['POSTGRES_DB', 'POSTGRES_USER', 'POSTGRES_PASSWORD']) {
    if (typeof env[key] !== 'string' || !env[key].trim()) {
      throw new Error(`Set ${key} before starting PlateShare.`);
    }
  }

  const rawPgPort = env.POSTGRES_PORT;
  const pgPort = rawPgPort === undefined || rawPgPort === '' ? 5432 : Number(rawPgPort);
  if (!Number.isInteger(pgPort) || pgPort < 1 || pgPort > 65535) {
    throw new Error('POSTGRES_PORT must be a valid TCP port (1-65535).');
  }

  const rawPort = env.PORT;
  let port = 3000;
  if (rawPort !== undefined && rawPort !== '') {
    if (!/^\d+$/.test(rawPort)) {
      throw new Error('PORT must be a valid TCP port (0-65535).');
    }
    port = Number(rawPort);
    if (!Number.isInteger(port) || port < 0 || port > 65535) {
      throw new Error('PORT must be a valid TCP port (0-65535).');
    }
  }

  const sessionSecret = typeof env.SESSION_SECRET === 'string' ? env.SESSION_SECRET.trim() : '';
  if (sessionSecret.length < 16) {
    throw new Error('Set SESSION_SECRET (at least 16 characters) before starting PlateShare.');
  }
  if (env.NODE_ENV === 'production' && PLACEHOLDER_SECRETS.has(sessionSecret)) {
    throw new Error('Replace the example SESSION_SECRET placeholder before running in production.');
  }

  return {
    dbConfig: {
      host: env.POSTGRES_HOST || 'db',
      port: pgPort,
      database: env.POSTGRES_DB,
      user: env.POSTGRES_USER,
      password: env.POSTGRES_PASSWORD,
      max: Number(env.POSTGRES_POOL_MAX || 20),
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
    },
    port,
    sessionSecret,
    secureCookies: env.NODE_ENV === 'production',
    trustProxy: env.SESSION_TRUST_PROXY || false,
  };
}

async function start() {
  const config = validateConfig(process.env);
  const db = pgp(config.dbConfig);

  try {
    const applied = await runMigrations(db);
    if (applied.length) console.log(`Applied migrations: ${applied.join(', ')}`);
    await pruneExpiredSessionData(db);
  } catch (error) {
    pgp.end();
    throw error;
  }

  const app = createApp(db, {
    sessionSecret: config.sessionSecret,
    sessionStore: new PostgresSessionStore(db),
    secureCookies: config.secureCookies,
    trustProxy: config.trustProxy,
  });

  const server = app.listen(config.port, () => {
    console.log(`Server is listening on port ${server.address().port}`);
  });

  const cleanupTimer = setInterval(() => {
    pruneExpiredSessionData(db).catch(error => console.error('Session cleanup failed:', error.message));
  }, 60 * 60 * 1000);
  cleanupTimer.unref();

  let shuttingDown = false;
  function shutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;
    clearInterval(cleanupTimer);
    const forceTimer = setTimeout(() => {
      server.closeAllConnections?.();
      pgp.end();
      process.exit(1);
    }, 10_000);
    forceTimer.unref();

    server.close(error => {
      clearTimeout(forceTimer);
      pgp.end();
      if (error) {
        console.error(`Error closing server on ${signal}:`, error.message);
        process.exitCode = 1;
      }
      process.exit();
    });
    server.closeIdleConnections?.();
  }

  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));

  return { app, db, server, shutdown };
}

if (require.main === module) {
  start().catch(error => {
    console.error('Server startup failed:', error.message);
    pgp.end();
    process.exitCode = 1;
  });
}

module.exports = { validateConfig, start };
