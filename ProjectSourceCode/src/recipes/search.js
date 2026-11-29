const { literalSearchPattern } = require('../search');

// Both recipe lists use alias r. The caller supplies the SQL parameter position.
function recipeSearch(value, parameter) {
  const q = typeof value === 'string' ? value.trim().slice(0, 100) : '';
  const pattern = literalSearchPattern(q);
  const condition = q ? `(r.title ILIKE ${parameter} OR r.cuisine ILIKE ${parameter}
    OR EXISTS (
      SELECT 1 FROM recipe_ingredients ri JOIN ingredients i USING (ingredient_id)
      WHERE ri.recipe_id = r.recipe_id AND i.name ILIKE ${parameter}
    ))` : 'TRUE';
  return { q, pattern, condition };
}

module.exports = { recipeSearch };
