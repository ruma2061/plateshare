const { getIngredients } = require('./ingredients');
const { cartMeasure } = require('./cartMeasure');
const { recipeVisibility } = require('./visibility');

const recipeSelect = `SELECT r.recipe_id, r.title, COALESCE(r.servings, 1) AS base
  FROM recipes r LEFT JOIN users u ON u.user_id = r.user_id
  WHERE r.recipe_id = $2 AND ${recipeVisibility}`;

function getCart(db, owner) {
  return db.any(`SELECT c.item_id, trim(i.name) AS name, c.unit, trim_scale(c.quantity)::text AS quantity,
      c.note, c.already_have, c.added_at::date::text AS added,
      (SELECT json_agg(s ORDER BY s.source_id) FROM shopping_cart_sources s WHERE s.item_id = c.item_id) AS sources
    FROM shopping_cart_items c JOIN ingredients i USING (ingredient_id)
    WHERE c.user_id = $1 ORDER BY c.item_id`, [owner]);
}

async function addSource(tx, owner, source, ingredients) {
  for (const ingredient of ingredients) {
    // An unspecified amount (e.g. salt to taste) starts at one purchase and stays separate.
    const { quantity, unit, note } = cartMeasure(ingredient);
    const measured = Number(quantity) > 0 && Number.isFinite(Number(quantity));
    const item = await tx.one(`INSERT INTO shopping_cart_items
      (user_id, ingredient_id, merge_name, unit, quantity, note)
      VALUES ($1, $2, CASE WHEN $3 THEN lower(trim($4)) END, lower(trim($5)),
        CASE WHEN $3 THEN greatest(0.00001, round($6::numeric * $7 / $8, 5)) ELSE 1 END, $9)
      ON CONFLICT (user_id, merge_name, unit) DO UPDATE
        SET quantity = shopping_cart_items.quantity + EXCLUDED.quantity
      RETURNING item_id`, [owner, ingredient.ingredient_id, measured, ingredient.name,
      unit, measured ? quantity : 1, source.servings, source.base, note]);
    await tx.none(`INSERT INTO shopping_cart_sources (item_id, recipe_id, title, servings, meal_id, meal_date, slot)
      VALUES ($1, $2, $3, $4, $5, $6, $7)`, [item.item_id, source.recipe_id, source.title,
      source.servings, source.meal_id || null, source.date || null, source.slot || null]);
  }
}

function addRecipe(db, owner, recipeId, servings, ids) {
  return db.tx(async tx => {
    await tx.one('SELECT user_id FROM users WHERE user_id = $1 FOR UPDATE', [owner]);
    const recipe = await tx.oneOrNone(recipeSelect, [owner, recipeId]);
    if (!recipe) return false;
    const selected = (await getIngredients(tx, recipeId)).filter(row => ids.includes(row.ingredient_id));
    if (!selected.length || selected.length !== ids.length) return false;
    await addSource(tx, owner, { ...recipe, servings }, selected);
    return true;
  });
}

function addMeals(db, owner, ids) {
  return db.tx(async tx => {
    await tx.one('SELECT user_id FROM users WHERE user_id = $1 FOR UPDATE', [owner]);
    const meals = await tx.any(`SELECT m.meal_id, m.meal_date::text AS date, m.slot, m.servings,
        r.recipe_id, r.title, COALESCE(r.servings, 1) AS base
      FROM planned_meals m JOIN recipes r USING (recipe_id) LEFT JOIN users u ON u.user_id = r.user_id
      WHERE m.user_id = $1 AND m.meal_id = ANY($2::int[]) AND ${recipeVisibility}`, [owner, ids]);
    if (meals.length !== ids.length) return false;
    for (const id of ids) {
      const meal = meals.find(row => row.meal_id === id);
      await addSource(tx, owner, meal, await getIngredients(tx, meal.recipe_id));
    }
    return true;
  });
}

module.exports = { getCart, addRecipe, addMeals };
