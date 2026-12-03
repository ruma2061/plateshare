const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createDatabase } = require('./helpers/database');
const { addRecipe } = require('../src/recipes/shopping');

test('every seeded catalog ingredient can be selected and retains its ingredient ID in the cart', async () => {
  const db = await createDatabase({ seed: true });
  try {
    const user = await db.one("INSERT INTO users (username, password_hash) VALUES ('catalog_cart', 'hash') RETURNING user_id");
    const recipe = await db.one("INSERT INTO recipes (user_id, title, directions) VALUES ($1, 'Catalog coverage', 'Test') RETURNING recipe_id",
      [user.user_id]);
    await db.none('INSERT INTO recipe_ingredients (recipe_id, ingredient_id) SELECT $1, ingredient_id FROM ingredients', [recipe.recipe_id]);
    const ids = await db.any('SELECT ingredient_id FROM ingredients ORDER BY ingredient_id');
    assert.ok(ids.length > 0);
    assert.equal(await addRecipe(db, user.user_id, recipe.recipe_id, 1, ids.map(row => row.ingredient_id)), true);
    const actual = await db.any('SELECT ingredient_id FROM shopping_cart_items WHERE user_id = $1 ORDER BY ingredient_id', [user.user_id]);
    assert.deepEqual(actual, ids);
  } finally {
    await db.engine.close();
  }
});
