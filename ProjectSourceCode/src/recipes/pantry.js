const { asyncRoute } = require('../lib/http');
const { presentRecipe } = require('./presentation');
const { parsePageNumber } = require('./query');
const { recipeVisibility } = require('./visibility');
const { registerPantryScanRoute } = require('./pantryScan');

const PAGE_SIZE = 12;
const MAX_INGREDIENTS = 8;
const MAX_SEARCH_LENGTH = 300;
const MAX_NAME_LENGTH = 100;

const pantrySuggestions = [
  { label: 'Chicken, garlic, onion', have: 'chicken, garlic, onion' },
  { label: 'Eggs, milk, flour', have: 'eggs, milk, flour' },
  { label: 'Rice, lemon, butter', have: 'rice, lemon, butter' },
  { label: 'Tomatoes, basil, olive oil', have: 'tomatoes, basil, olive oil' },
].map(item => ({ ...item, url: `/recipes/pantry?${new URLSearchParams({ have: item.have })}` }));

function parsePantryInput(raw) {
  // Repeated `have` fields (the fridge-scan checkboxes) arrive as an array of names.
  if (Array.isArray(raw) && raw.every(value => typeof value === 'string')) {
    raw = raw.map(value => value.trim()).filter(Boolean).join(', ');
  }
  if (raw !== undefined && typeof raw !== 'string') {
    return { have: '', names: [], error: 'Enter a single comma-separated list of ingredients.' };
  }
  const have = typeof raw === 'string' ? raw.trim() : '';
  if (have.includes('\0')) {
    return {
      have: have.replaceAll('\0', '').slice(0, MAX_SEARCH_LENGTH),
      names: [],
      error: 'Ingredient search cannot contain null characters.',
    };
  }
  if (have.length > MAX_SEARCH_LENGTH) {
    return {
      have: have.slice(0, MAX_SEARCH_LENGTH),
      names: [],
      error: `Ingredient search must be ${MAX_SEARCH_LENGTH} characters or less.`,
    };
  }
  const names = have.split(',').map(name => name.trim()).filter(Boolean);
  if (names.some(name => name.length > MAX_NAME_LENGTH)) {
    return {
      have,
      names: [],
      error: `Each ingredient name must be ${MAX_NAME_LENGTH} characters or less.`,
    };
  }
  return { have, names, error: null };
}

function registerPantryRoute(router, { db, verifyCsrf, detectIngredients, scanCooldownMs }) {
  registerPantryScanRoute(router, {
    db, verifyCsrf, pantrySuggestions, maxChecked: MAX_INGREDIENTS, detectIngredients, scanCooldownMs,
  });
  router.get('/recipes/pantry', asyncRoute(async (req, res) => {
    const title = 'Cook with what you have';
    const { have, names, error } = parsePantryInput(req.query.have);
    if (error) {
      return res.status(400).render('pages/pantry', { title, have, error, pantrySuggestions });
    }
    if (!names.length) return res.render('pages/pantry', { title, have, pantrySuggestions });

    const userId = req.session.user.user_id;
    const requestedPage = parsePageNumber(req.query.page, 5);

    // Deduplicate and count via PostgreSQL LOWER() in the same round-trip as counting matches.
    const meta = await db.one(`
      WITH pantry AS (
        SELECT DISTINCT LOWER(name) AS name
        FROM UNNEST($2::text[]) AS ingredients(name)
      ),
      pantry_meta AS (
        SELECT COUNT(*)::int AS ingredient_count FROM pantry
      )
      SELECT
        (SELECT ingredient_count FROM pantry_meta) AS ingredient_count,
        CASE WHEN (SELECT ingredient_count FROM pantry_meta) > $3 THEN 0
        ELSE (
          SELECT COUNT(*)::int FROM recipes r
          LEFT JOIN users u ON u.user_id = r.user_id
          WHERE ${recipeVisibility}
            AND EXISTS (
              SELECT 1 FROM recipe_ingredients ri
              JOIN ingredients i ON i.ingredient_id = ri.ingredient_id
              JOIN pantry p ON LOWER(BTRIM(i.name)) = p.name
              WHERE ri.recipe_id = r.recipe_id
            )
        ) END AS total`,
    [userId, names, MAX_INGREDIENTS]);

    if (meta.ingredient_count > MAX_INGREDIENTS) {
      return res.status(400).render('pages/pantry', {
        title,
        have,
        pantrySuggestions,
        error: `Enter up to ${MAX_INGREDIENTS} ingredient names separated by commas.`,
      });
    }

    const total = meta.total;
    const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const page = Math.min(requestedPage, pageCount);
    const rows = total === 0 ? [] : await db.any(`
      WITH pantry AS (
        SELECT DISTINCT LOWER(name) AS name
        FROM UNNEST($2::text[]) AS ingredients(name)
      ),
      recipe_names AS (
        SELECT DISTINCT ON (ri.recipe_id, LOWER(BTRIM(i.name)))
          ri.recipe_id, i.name, LOWER(BTRIM(i.name)) AS normalized
        FROM recipes r
        LEFT JOIN users u ON u.user_id = r.user_id
        JOIN recipe_ingredients ri ON ri.recipe_id = r.recipe_id
        JOIN ingredients i ON i.ingredient_id = ri.ingredient_id
        WHERE ${recipeVisibility}
          AND EXISTS (
            SELECT 1 FROM recipe_ingredients ri2
            JOIN ingredients i2 ON i2.ingredient_id = ri2.ingredient_id
            JOIN pantry p2 ON LOWER(BTRIM(i2.name)) = p2.name
            WHERE ri2.recipe_id = r.recipe_id
          )
        ORDER BY ri.recipe_id, LOWER(BTRIM(i.name)), ri.position NULLS LAST, i.name
      ),
      matches AS (
        SELECT recipe_names.recipe_id, COUNT(pantry.name)::int AS matched,
          COALESCE(ARRAY_AGG(recipe_names.name ORDER BY recipe_names.name) FILTER (WHERE pantry.name IS NULL), '{}') AS missing
        FROM recipe_names LEFT JOIN pantry ON recipe_names.normalized = pantry.name
        GROUP BY recipe_names.recipe_id
        HAVING COUNT(pantry.name) > 0
      )
      SELECT r.recipe_id, r.title, r.cuisine, r.description, r.prep_time, r.cook_time,
             r.image_url, r.image_source_url, r.recipe_type, matches.matched, matches.missing
      FROM matches
      JOIN recipes r ON r.recipe_id = matches.recipe_id
      ORDER BY CARDINALITY(matches.missing), matches.matched DESC, r.recipe_id DESC
      LIMIT $3 OFFSET $4`,
    [userId, names, PAGE_SIZE, (page - 1) * PAGE_SIZE]);

    const link = targetPage => '/recipes/pantry?' + new URLSearchParams({ have, page: String(targetPage) });
    return res.render('pages/pantry', {
      title, have, pantryQuery: new URLSearchParams({ have }).toString(), searched: true, pantrySuggestions,
      recipes: rows.map(row => presentRecipe(row)),
      page, pageCount, total,
      firstUrl: page > 1 ? link(1) : null,
      previousUrl: page > 1 ? link(page - 1) : null,
      nextUrl: page < pageCount ? link(page + 1) : null,
    });
  }));
}

module.exports = { registerPantryRoute, parsePantryInput, MAX_INGREDIENTS };
