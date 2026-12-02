const { readdir, readFile } = require('node:fs/promises');
const path = require('node:path');

const MIGRATIONS_DIR = path.join(__dirname, '../init_data');
const TX_CONTROL_RE = /^(?:BEGIN|COMMIT)(?:\s+(?:WORK|TRANSACTION))?$/i;

function splitSqlStatements(sql) {
  const statements = [];
  let current = '';
  let i = 0;

  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];

    // Single-line comment
    if (ch === '-' && next === '-') {
      i += 2;
      while (i < sql.length && sql[i] !== '\n') i += 1;
      current += '\n';
      continue;
    }

    // Block comment (supports PostgreSQL nested block comments)
    if (ch === '/' && next === '*') {
      let depth = 1;
      i += 2;
      while (i < sql.length && depth > 0) {
        if (sql[i] === '/' && sql[i + 1] === '*') {
          depth += 1;
          i += 2;
        } else if (sql[i] === '*' && sql[i + 1] === '/') {
          depth -= 1;
          i += 2;
        } else {
          i += 1;
        }
      }
      current += ' ';
      continue;
    }

    // Single-quoted string literal
    if (ch === "'") {
      current += ch;
      i += 1;
      while (i < sql.length) {
        current += sql[i];
        if (sql[i] === "'" && sql[i + 1] === "'") {
          current += sql[i + 1];
          i += 2;
        } else if (sql[i] === "'") {
          i += 1;
          break;
        } else {
          i += 1;
        }
      }
      continue;
    }

    // Double-quoted identifier
    if (ch === '"') {
      current += ch;
      i += 1;
      while (i < sql.length) {
        current += sql[i];
        if (sql[i] === '"' && sql[i + 1] === '"') {
          current += sql[i + 1];
          i += 2;
        } else if (sql[i] === '"') {
          i += 1;
          break;
        } else {
          i += 1;
        }
      }
      continue;
    }

    // Dollar-quoted string literal
    if (ch === '$') {
      const tagMatch = /^\$(?:[A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i));
      if (tagMatch) {
        const tag = tagMatch[0];
        const end = sql.indexOf(tag, i + tag.length);
        if (end !== -1) {
          current += sql.slice(i, end + tag.length);
          i = end + tag.length;
          continue;
        }
      }
    }

    if (ch === ';') {
      const trimmed = current.trim();
      if (trimmed && !TX_CONTROL_RE.test(trimmed)) {
        statements.push(trimmed);
      }
      current = '';
      i += 1;
      continue;
    }

    current += ch;
    i += 1;
  }

  const trailing = current.trim();
  if (trailing && !TX_CONTROL_RE.test(trailing)) {
    statements.push(trailing);
  }
  return statements;
}

async function runMigrations(db, { dir = MIGRATIONS_DIR } = {}) {
  await db.none(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  const files = (await readdir(dir))
    .filter(name => /^zz_.*\.sql$/.test(name))
    .sort();

  const appliedRows = await db.any('SELECT filename FROM schema_migrations');
  const appliedSet = new Set(appliedRows.map(row => row.filename));
  const newlyApplied = [];

  for (const filename of files) {
    if (appliedSet.has(filename)) continue;

    const sql = await readFile(path.join(dir, filename), 'utf8');
    const statements = splitSqlStatements(sql);

    await db.tx(async t => {
      const already = await t.oneOrNone(
        'SELECT filename FROM schema_migrations WHERE filename = $1',
        [filename]
      );
      if (already) return;

      for (const statement of statements) {
        await t.none(statement);
      }

      await t.none(
        'INSERT INTO schema_migrations (filename) VALUES ($1) ON CONFLICT (filename) DO NOTHING',
        [filename]
      );
    });

    newlyApplied.push(filename);
  }

  return newlyApplied;
}

async function main() {
  for (const key of ['POSTGRES_DB', 'POSTGRES_USER', 'POSTGRES_PASSWORD']) {
    if (typeof process.env[key] !== 'string' || !process.env[key].trim()) {
      throw new Error(`Set ${key} before running migrations.`);
    }
  }

  const pgp = require('pg-promise')();
  const db = pgp({
    host: process.env.POSTGRES_HOST || 'db',
    port: Number(process.env.POSTGRES_PORT || 5432),
    database: process.env.POSTGRES_DB,
    user: process.env.POSTGRES_USER,
    password: process.env.POSTGRES_PASSWORD,
  });

  try {
    const applied = await runMigrations(db);
    if (applied.length > 0) {
      console.log(`Applied migrations: ${applied.join(', ')}`);
    } else {
      console.log('No pending migrations.');
    }
  } finally {
    pgp.end();
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error('Database migration failed:', error.message);
    process.exitCode = 1;
  });
}

module.exports = { runMigrations, splitSqlStatements };
