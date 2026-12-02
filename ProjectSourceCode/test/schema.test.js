const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { readdir } = require('node:fs/promises');
const path = require('node:path');
const { createDatabase, applySchema } = require('./helpers/database');
const { runMigrations } = require('../src/db/migrate');

let db;

before(async () => {
  // Seed the old schema first, then upgrade it exactly like an existing install.
  db = await createDatabase({ baseOnly: true });
  await db.none("INSERT INTO users (username, password_hash) VALUES ('cook', 'hash')");
  await db.none("INSERT INTO recipes (user_id, title, directions) VALUES (1, 'Soup', 'Simmer')");
  await db.none('INSERT INTO ratings (user_id, recipe_id, rating) VALUES (1, 1, 4)');
  await applySchema(db.engine);
});
after(async () => { await db?.engine.close(); });

test('nutrition is optional and preserves zero; the database rejects negative or nonfinite values', async () => {
  const recipe = await db.one('SELECT calories, protein_g, carbs_g, fat_g FROM recipes WHERE recipe_id = 1');
  assert.deepEqual(recipe, { calories: null, protein_g: null, carbs_g: null, fat_g: null });
  await db.none('UPDATE recipes SET calories = 0, protein_g = 2.5 WHERE recipe_id = 1');
  assert.equal(Number((await db.one('SELECT calories FROM recipes WHERE recipe_id = 1')).calories), 0);
  for (const value of [-1, 'NaN', 'Infinity', 100000000]) {
    await assert.rejects(db.none('UPDATE recipes SET fat_g = $1 WHERE recipe_id = 1', [value]));
  }
});

test('saved recipes cannot duplicate and are removed with their recipe', async () => {
  await db.none("INSERT INTO recipes (title, directions, recipe_type) VALUES ('Official soup', 'Simmer', 'official')");
  await db.none('INSERT INTO saved_recipes (user_id, recipe_id) VALUES (1, 2)');
  await assert.rejects(db.none('INSERT INTO saved_recipes (user_id, recipe_id) VALUES (1, 2)'), { code: '23505' });
  await assert.rejects(db.none('INSERT INTO saved_recipes (user_id, recipe_id) VALUES (1, 999)'), { code: '23503' });
  await db.none('DELETE FROM recipes WHERE recipe_id = 2');
  assert.equal((await db.one('SELECT COUNT(*)::int AS count FROM saved_recipes')).count, 0);
});

test('reapplying initialization and migration preserves accounts, recipes, ratings and saves', async () => {
  await db.none('INSERT INTO saved_recipes (user_id, recipe_id) VALUES (1, 1)');
  await applySchema(db.engine);
  assert.equal((await db.one('SELECT username FROM users WHERE user_id = 1')).username, 'cook');
  assert.equal((await db.one('SELECT rating FROM ratings WHERE recipe_id = 1')).rating, 4);
  assert.equal((await db.one('SELECT COUNT(*)::int AS count FROM saved_recipes')).count, 1);
});

test('legacy databases gain privacy and follow tables without resetting existing content', async () => {
  const legacy = await createDatabase({ baseOnly: true });
  try {
    await legacy.engine.exec(`DROP TABLE follows, follow_requests;
      ALTER TABLE users DROP COLUMN is_private;
      INSERT INTO users (username, password_hash) VALUES ('legacy', 'hash');
      INSERT INTO recipes (user_id, title, directions) VALUES (1, 'Original recipe', 'Cook');
      INSERT INTO ratings (user_id, recipe_id, rating) VALUES (1, 1, 5);`);
    await applySchema(legacy.engine);
    const columns = await legacy.any("SELECT column_name FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'is_private'");
    assert.equal(columns.length, 1, 'The migration must add privacy to an existing users table');
    assert.deepEqual(await legacy.one('SELECT username, is_private FROM users WHERE user_id = 1'), { username: 'legacy', is_private: false });
    await applySchema(legacy.engine);
    assert.equal((await legacy.one('SELECT rating FROM ratings WHERE recipe_id = 1')).rating, 5);
    assert.equal((await legacy.one('SELECT title FROM recipes WHERE recipe_id = 1')).title, 'Original recipe');
  } finally {
    await legacy.engine.close();
  }
});

test('zz_014 adds schema_migrations, image_source_url, and indexes; runMigrations is transactional and idempotent', async () => {
  const indexes = await db.any(`
    SELECT indexname FROM pg_indexes
    WHERE indexname IN (
      'idx_recipes_created_at_id',
      'idx_recipes_featured',
      'idx_recipe_ingredients_ingredient_id',
      'idx_follow_requests_requester_id'
    )
  `);
  assert.equal(indexes.length, 4);

  const columns = await db.any(
    "SELECT column_name FROM information_schema.columns WHERE table_name = 'recipes' AND column_name = 'image_source_url'"
  );
  assert.equal(columns.length, 1);

  const tables = await db.any(
    "SELECT table_name FROM information_schema.tables WHERE table_name = 'schema_migrations'"
  );
  assert.equal(tables.length, 1);

  const fresh = await createDatabase({ baseOnly: true });
  try {
    const migrationFiles = (await readdir(path.join(__dirname, '../src/init_data')))
      .filter(name => /^zz_.*\.sql$/.test(name))
      .sort();

    const firstRun = await runMigrations(fresh);
    assert.deepEqual(firstRun, migrationFiles);

    const recorded = await fresh.any('SELECT filename FROM schema_migrations ORDER BY filename');
    assert.deepEqual(recorded.map(row => row.filename), migrationFiles);

    const secondRun = await runMigrations(fresh);
    assert.deepEqual(secondRun, []);
  } finally {
    await fresh.engine.close();
  }
});

test('startup migrations backfill missing catalog photos on an existing database', async () => {
  const legacy = await createDatabase({ baseOnly: true });
  try {
    const custom = 'https://example.com/custom-pork-photo.jpg';
    await legacy.none(`
      INSERT INTO recipes (recipe_id, title, description, directions, recipe_type, image_url)
      VALUES
        (1427, 'Boiled Turnip Greens Recipe',
          'Source: cookeatshare.com/recipes/boiled-turnip-greens-57220',
          'Simmer the greens until tender.', 'official', NULL),
        (1426, 'Pork Tenderloin',
          'Source: www.cookbooks.com/Recipe-Details.aspx?id=1065504',
          'Cook and slice the pork.', 'official', $1)
    `, [custom]);

    const applied = await runMigrations(legacy);
    assert.ok(applied.includes('zz_015_z_catalog_curated_photos.sql'));
    const greens = await legacy.one('SELECT image_url, image_source_url FROM recipes WHERE recipe_id = 1427');
    assert.match(greens.image_url, /^https:\/\/www\.thespruceeats\.com\/thmb\/.+southern-style-turnip-greens/);
    assert.equal(greens.image_source_url, 'https://www.thespruceeats.com/southern-style-turnip-greens-3061923');
    assert.equal((await legacy.one('SELECT image_url FROM recipes WHERE recipe_id = 1426')).image_url, custom);
    assert.deepEqual(await runMigrations(legacy), []);
  } finally {
    await legacy.engine.close();
  }
});
