const { presentRecipe } = require('./presentation');
const { recipeVisibility } = require('./visibility');
const { randomUUID } = require('node:crypto');

const PAGE_SIZE = 12;
const MAX_INGREDIENTS = 8;
const MAX_SEARCH_LENGTH = 300;
const pantryNamesSql = `SELECT UNNEST($2::text[]) AS name`;
const ingredientNameSql = 'LOWER(BTRIM(i.name))';

function missingPantryIngredients(db, recipeId, names) {
  return db.any(`WITH pantry AS (${pantryNamesSql})
    SELECT DISTINCT ON (${ingredientNameSql}) i.name, ri.quantity, ri.unit, ri.notes
    FROM recipe_ingredients ri JOIN ingredients i USING (ingredient_id)
    LEFT JOIN pantry ON ${ingredientNameSql} = pantry.name
    WHERE ri.recipe_id = $1 AND pantry.name IS NULL
    ORDER BY ${ingredientNameSql}, ri.position NULLS LAST, i.name`, [recipeId, names]);
}

async function parsePantryInput(db, raw) {
  const have = typeof raw === 'string' ? raw.trim() : '';
  const names = have.split(',').map(name => name.trim()).filter(Boolean);
  if ((raw !== undefined && typeof raw !== 'string') || have.length > MAX_SEARCH_LENGTH
      || have.includes('\0') || names.some(name => name.length > 100)) {
    return { have: have.slice(0, MAX_SEARCH_LENGTH), invalid: true };
  }
  // Use PostgreSQL casing both here and when matching recipe ingredients.
  const normalized = names.length ? await db.any(`SELECT DISTINCT LOWER(name) AS name
    FROM UNNEST($1::text[]) AS ingredients(name)`, [names]) : [];
  return { have, names: normalized.map(row => row.name), invalid: normalized.length > MAX_INGREDIENTS };
}

function registerPantryRoute(router, { db, selectRecipe, asyncRoute }) {
  router.get('/recipes/pantry', asyncRoute(async (req, res) => {
    const title = 'Cook with what you have';
    const { have, names, invalid } = await parsePantryInput(db, req.query.have);
    if (invalid) {
      return res.status(400).render('pages/pantry', {
        title, have,
        error: `Enter up to ${MAX_INGREDIENTS} ingredient names separated by commas.`,
      });
    }
    if (!names.length) return res.render('pages/pantry', { title, have });

    const userId = req.session.user.user_id;
    const rawPage = req.query.page;
    const requestedPage = typeof rawPage === 'string' && /^[1-9]\d{0,4}$/.test(rawPage) ? Number(rawPage) : 1;
    const rows = await db.any(`
      WITH visible AS (${selectRecipe} WHERE ${recipeVisibility}),
      pantry AS (${pantryNamesSql}),
      recipe_names AS (
        SELECT DISTINCT ON (ri.recipe_id, ${ingredientNameSql}) ri.recipe_id, i.name, ${ingredientNameSql} AS normalized
        FROM visible JOIN recipe_ingredients ri USING (recipe_id) JOIN ingredients i USING (ingredient_id)
        ORDER BY ri.recipe_id, ${ingredientNameSql}, ri.position NULLS LAST, i.name
      ),
      matches AS (
        SELECT recipe_names.recipe_id, COUNT(pantry.name)::int AS matched,
          COALESCE(ARRAY_AGG(recipe_names.name ORDER BY recipe_names.name) FILTER (WHERE pantry.name IS NULL), '{}') AS missing
        FROM recipe_names LEFT JOIN pantry ON recipe_names.normalized = pantry.name
        GROUP BY recipe_names.recipe_id
        HAVING COUNT(pantry.name) > 0
      )
      SELECT visible.*, matches.matched, matches.missing
      FROM visible JOIN matches USING (recipe_id)
      ORDER BY CARDINALITY(matches.missing), matches.matched DESC, visible.recipe_id DESC
      LIMIT $3 OFFSET $4`,
    [userId, names, PAGE_SIZE + 1, (requestedPage - 1) * PAGE_SIZE]);
    const link = page => '/recipes/pantry?' + new URLSearchParams({ have, page });
    return res.render('pages/pantry', {
      title, have, searched: true,
      recipes: rows.slice(0, PAGE_SIZE).map(row => ({ ...presentRecipe(row), shoppingRequestId: randomUUID() })),
      previousUrl: requestedPage > 1 ? link(requestedPage - 1) : null,
      nextUrl: rows.length > PAGE_SIZE ? link(requestedPage + 1) : null,
    });
  }));
}

module.exports = { registerPantryRoute, parsePantryInput, missingPantryIngredients };
