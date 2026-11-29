const { presentRecipe } = require('./presentation');
const { recipeVisibility } = require('./visibility');

const PAGE_SIZE = 12;
const MAX_INGREDIENTS = 8;
const MAX_SEARCH_LENGTH = 300;

function registerPantryRoute(router, { db, selectRecipe, asyncRoute }) {
  router.get('/recipes/pantry', asyncRoute(async (req, res) => {
    const title = 'Cook with what you have';
    const raw = req.query.have;
    const have = typeof raw === 'string' ? raw.trim() : '';
    const names = have.split(',').map(name => name.trim()).filter(Boolean);
    const uniqueNames = [...new Map(names.map(name => [name.toLowerCase(), name])).values()];
    if ((raw !== undefined && typeof raw !== 'string') || have.length > MAX_SEARCH_LENGTH
        || have.includes('\0') || names.some(name => name.length > 100) || uniqueNames.length > MAX_INGREDIENTS) {
      return res.status(400).render('pages/pantry', {
        title, have: have.slice(0, MAX_SEARCH_LENGTH),
        error: `Enter up to ${MAX_INGREDIENTS} ingredient names separated by commas.`,
      });
    }
    if (!uniqueNames.length) return res.render('pages/pantry', { title, have });

    const userId = req.session.user.user_id;
    const rawPage = req.query.page;
    const requestedPage = typeof rawPage === 'string' && /^[1-9]\d{0,4}$/.test(rawPage) ? Number(rawPage) : 1;
    const rows = await db.any(`
      WITH visible AS (${selectRecipe} WHERE ${recipeVisibility}),
      pantry AS (SELECT DISTINCT LOWER(name) AS name FROM UNNEST($2::text[]) AS ingredients(name)),
      matches AS (
        SELECT ri.recipe_id, COUNT(pantry.name)::int AS matched,
          COALESCE(ARRAY_AGG(i.name ORDER BY i.name) FILTER (WHERE pantry.name IS NULL), '{}') AS missing
        FROM visible JOIN recipe_ingredients ri USING (recipe_id)
        JOIN ingredients i USING (ingredient_id)
        LEFT JOIN pantry ON LOWER(i.name) = pantry.name
        GROUP BY ri.recipe_id
        HAVING COUNT(pantry.name) > 0
      )
      SELECT visible.*, matches.matched, matches.missing
      FROM visible JOIN matches USING (recipe_id)
      ORDER BY CARDINALITY(matches.missing), matches.matched DESC, visible.recipe_id DESC
      LIMIT $3 OFFSET $4`,
    [userId, uniqueNames, PAGE_SIZE + 1, (requestedPage - 1) * PAGE_SIZE]);
    const link = page => '/recipes/pantry?' + new URLSearchParams({ have, page });
    return res.render('pages/pantry', {
      title, have, searched: true,
      recipes: rows.slice(0, PAGE_SIZE).map(presentRecipe),
      previousUrl: requestedPage > 1 ? link(requestedPage - 1) : null,
      nextUrl: rows.length > PAGE_SIZE ? link(requestedPage + 1) : null,
    });
  }));
}

module.exports = { registerPantryRoute };
