const { LIKE_ESCAPE, readSearchTerm, literalSearchPattern } = require('../search');

// Both recipe lists use alias r by default. The caller supplies the SQL parameter position.
function recipeSearch(value, parameter, alias = 'r') {
  const q = readSearchTerm(value);
  const pattern = literalSearchPattern(q);
  const condition = q ? `(${alias}.title ILIKE ${parameter} ${LIKE_ESCAPE}
    OR ${alias}.cuisine ILIKE ${parameter} ${LIKE_ESCAPE}
    OR EXISTS (
      SELECT 1 FROM recipe_ingredients ri JOIN ingredients i USING (ingredient_id)
      WHERE ri.recipe_id = ${alias}.recipe_id AND i.name ILIKE ${parameter} ${LIKE_ESCAPE}
    ))` : 'TRUE';
  return { q, pattern, condition };
}

module.exports = { recipeSearch };
