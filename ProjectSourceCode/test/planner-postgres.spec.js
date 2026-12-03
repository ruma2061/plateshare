const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const pgp = require('pg-promise')();
const { applyChange, mealsBetween } = require('../src/planner/store');

if (process.env.NODE_ENV !== 'test' || !process.env.POSTGRES_DB?.endsWith('_test')) {
  throw new Error('Tests must use an isolated test database');
}

describe('Concurrent planner writes on PostgreSQL', () => {
  const db = pgp({
    application_name: 'plateshare-planner-tests',
    host: process.env.POSTGRES_HOST, port: Number(process.env.POSTGRES_PORT || 5432),
    database: process.env.POSTGRES_DB, user: process.env.POSTGRES_USER, password: process.env.POSTGRES_PASSWORD,
  });
  let owner;
  after(async () => {
    try {
      if (owner) {
        await db.none('DELETE FROM recipes WHERE user_id = $1', [owner]);
        await db.none('DELETE FROM users WHERE user_id = $1', [owner]);
      }
    } finally {
      await db.$pool.end();
    }
  });

  it('requires review when two requests schedule the same empty slot concurrently', async () => {
    const user = await db.one('INSERT INTO users (username, password_hash) VALUES ($1, $2) RETURNING user_id',
      ['plan_' + randomBytes(6).toString('hex'), 'test']);
    owner = user.user_id;
    const { recipe_id } = await db.one(`INSERT INTO recipes (user_id, title, directions)
      VALUES ($1, 'Planner test soup', 'Simmer') RETURNING recipe_id`, [owner]);
    const form = { action: 'schedule', recipe: recipe_id, date: '2028-03-01', slot: 'lunch' };
    const results = await Promise.all([2, 3].map(servings => applyChange(db, owner, { ...form, servings })));
    const success = results.findIndex(result => result.date === form.date);
    assert.ok(success >= 0);
    const conflict = results[1 - success];
    assert.equal(conflict.collisions.length, 1);
    assert.ok(conflict.confirmation);
    const [meal] = await mealsBetween(db, owner, form.date, form.date);
    assert.equal(meal.servings, [2, 3][success]);
    assert.equal(conflict.collisions[0].occupied.meal_id, meal.meal_id);
  });
});
