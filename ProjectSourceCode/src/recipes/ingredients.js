const getIngredients = (db, recipeId) => db.any(`SELECT i.ingredient_id, i.name, ri.quantity, ri.unit, ri.notes
  FROM recipe_ingredients ri JOIN ingredients i USING (ingredient_id)
  WHERE ri.recipe_id = $1 ORDER BY ri.position NULLS LAST, i.name`, [recipeId]);

async function addIngredients(db, recipeId, ingredients) {
  if (!ingredients.length) return;
  const deduped = [];
  const seen = new Set();
  for (const ingredient of ingredients) {
    const key = ingredient.name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push({ ...ingredient, position: deduped.length + 1 });
  }
  const rows = JSON.stringify(deduped);
  // Acquire unique-name locks in the same order for concurrent recipe writes.
  await db.none(`INSERT INTO ingredients (name)
    SELECT name FROM jsonb_to_recordset($1::jsonb) AS input(name text) ORDER BY name
    ON CONFLICT (name) DO NOTHING`, [rows]);
  await db.none(`INSERT INTO recipe_ingredients (recipe_id, ingredient_id, quantity, unit, notes, position)
    SELECT $1, i.ingredient_id, input.quantity, input.unit, input.notes, input.position
    FROM jsonb_to_recordset($2::jsonb) AS input(name text, quantity numeric, unit text, notes text, position int)
    JOIN ingredients i USING (name)
    ON CONFLICT (recipe_id, ingredient_id) DO NOTHING`, [recipeId, rows]);
}

module.exports = { getIngredients, addIngredients };
