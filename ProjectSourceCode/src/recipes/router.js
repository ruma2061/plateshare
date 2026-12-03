const express = require('express');
const auth = require('../middleware/auth');
const { verifyCsrf } = require('../middleware/csrf');
const { asyncRoute, parsePositiveInt32, wantsJson, renderError } = require('../lib/http');
const { safeAvatarUrl, isSafeExternalHttpsUrl } = require('../lib/urls');
const { parseNutrition } = require('./nutrition');
const { registerPantryRoute, parsePantryInput } = require('./pantry');
const { presentRecipe } = require('./presentation');
const { selectRecipe, paginateRecipeQuery, buildLibraryStatsQuery } = require('./query');
const { recipeSearch } = require('./search');
const { recipeVisibility } = require('./visibility');
const { registerRatingRoutes } = require('./ratingRoutes');
const { registerDiscoverRoutes } = require('./discover');
const { ratingForDisplay, ratingOrder } = require('./rating');
const { loadComments, registerCommentRoutes } = require('./comments');
const { registerRecipeComposeRoutes } = require('./compose');
const { getIngredients } = require('./ingredients');
const { renderCookMode } = require('./cook');
const { sendRecipePhoto } = require('./photo');
const { listFilters, registerKitchenRoutes, recipeTools } = require('./kitchen');
const { registerImportRoutes } = require('./import');
const { loadSwaps, registerSwapRoutes } = require('./swaps');
const { loadCookPanel, registerCookLogRoutes } = require('./streaks');
const { registerDifficultyRoutes } = require('./difficulty');
const { notify } = require('../notifications/notify');

const { validDate, slots, period } = require('../planner/calendar');
const { mealsBetween } = require('../planner/store');

function plannerDestination(query) {
  if (!validDate(query.date)) return {};
  return slots.includes(query.slot) ? { date: query.date, slot: query.slot } : { date: query.date };
}

const PAGE_SIZE = 12;
const ORIGIN = 'http://plateshare.local';

function sourceHostOf(value) {
  const url = isSafeExternalHttpsUrl(value);
  if (!url) return null;
  return new URL(url).hostname.replace(/^www\./, '');
}

function localReturnTo(value, fallback) {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//')) return fallback;
  try {
    const url = new URL(value, ORIGIN);
    if (url.origin !== ORIGIN) return fallback;
    if (url.pathname === '/discover') {
      return url.pathname + url.search + (/^#feed-recipe-[1-9]\d*$/.test(url.hash) ? url.hash : '');
    }
    if (/^\/(my-recipes|recipes(?:\/[1-9]\d*)?|profile\/[A-Za-z0-9_]{3,20})$/.test(url.pathname)) {
      return url.pathname + url.search;
    }
  } catch { /* Use the recipe detail page for invalid return targets. */ }
  return fallback;
}

function createRecipeRouter(db, {
  renderCookDirectory, detectIngredients, scanCooldownMs, readVideoRecipe,
} = {}) {
  const router = express.Router();
  // Scope authentication setup to these features; login routes remain public.
  router.use(['/recipes', '/my-recipes'], (req, res, next) => {
    if (!req.session?.user && req.method === 'POST' && /^\/\d+\/(?:un)?save\/?$/i.test(req.path)
        && wantsJson(req)) {
      return res.status(401).json({ error: 'Sign in to save recipes.' });
    }
    return auth(req, res, next);
  }, (req, res, next) => {
    res.locals.libraryActive = req.originalUrl.split('?')[0].startsWith('/my-recipes');
    res.locals.recipesActive = !res.locals.libraryActive;
    next();
  });

  router.param('recipeId', (req, res, next, value) => {
    const recipeId = parsePositiveInt32(value);
    if (!recipeId) {
      return renderError(req, res, { status: 404, title: 'Recipe not found', message: 'Recipe not found.' });
    }
    req.recipeId = recipeId;
    next();
  });

  const loadRecipe = asyncRoute(async (req, res, next) => {
    const row = await db.oneOrNone(
      `${selectRecipe} WHERE r.recipe_id = $2 AND ${recipeVisibility}`,
      [req.session.user.user_id, req.recipeId]
    );
    if (!row) {
      return renderError(req, res, { status: 404, title: 'Recipe not found', message: 'Recipe not found.' });
    }
    req.recipeRecord = row;
    req.recipe = presentRecipe(row);
    next();
  });

  async function renderDetail(req, res, extra = {}) {
    const viewerId = req.session.user.user_id;
    const [ingredients, tools, cookPanel] = await Promise.all([
      getIngredients(db, req.recipeId),
      recipeTools(db, req.recipeId),
      loadCookPanel(db, viewerId, req.recipeId, req.query, req.recipeRecord),
    ]);
    const swaps = await loadSwaps(db, viewerId, ingredients);
    const pantryNames = new Set(parsePantryInput(req.query.have).names.map(name => name.toLowerCase()));
    return res.render('pages/recipe', {
      title: req.recipe.title,
      recipe: req.recipe, ingredients: ingredients.map(item => ({ ...item,
        onHand: pantryNames.has(item.name.trim().toLowerCase()),
        hasSwaps: swaps.swapIngredientIds?.has(item.ingredient_id),
      })),
      tools, cookPanel,
      swapGroups: swaps.swapGroups, swapChoices: swaps.swapChoices,
      swapAdded: req.query.swap === 'added', swapRemoved: req.query.swap === 'removed',
      sourceHost: sourceHostOf(req.recipe.source_url),
      scheduleParams: new URLSearchParams(plannerDestination(req.query)).toString(),
      ...await loadComments(db, req.recipeId, req.query, {
        viewerId,
        recipeOwnerId: req.recipe.user_id,
      }),
      isOwner: req.recipe.user_id === viewerId,
      nutritionInputs: req.recipe.nutrients,
      rating: ratingForDisplay(req.recipe),
      returnTo: `/recipes/${req.recipeId}`, ...extra,
    });
  }

  const listRecipes = isLibrary => asyncRoute(async (req, res) => {
    const userId = req.session.user.user_id;
    const view = req.query.view === 'rated' ? 'rated' : 'saved';
    const search = recipeSearch(req.query.q, '$2');
    const filters = listFilters(req.query);
    const { q } = search;
    const sort = ['recent', 'title', 'rating'].includes(req.query.sort) ? req.query.sort : 'recent';
    const params = q ? [userId, search.pattern] : [userId];
    const limitParam = `$${params.length + 1}`;
    const offsetParam = `$${params.length + 2}`;

    const countFrom = isLibrary
      ? (view === 'rated'
        ? 'FROM ratings my_rating JOIN recipes r ON r.recipe_id = my_rating.recipe_id LEFT JOIN users u ON u.user_id = r.user_id WHERE my_rating.user_id = $1'
        : 'FROM saved_recipes saved JOIN recipes r ON r.recipe_id = saved.recipe_id LEFT JOIN users u ON u.user_id = r.user_id WHERE saved.user_id = $1')
      : 'FROM recipes r LEFT JOIN users u ON u.user_id = r.user_id WHERE TRUE';
    const countSql = `SELECT COUNT(*)::int AS total ${countFrom} AND ${recipeVisibility} AND ${search.condition} AND ${filters.condition}`;

    const collection = isLibrary ? (view === 'rated' ? 'AND my_rating.rating_id IS NOT NULL' : 'AND saved.recipe_id IS NOT NULL') : '';
    const filter = `WHERE ${recipeVisibility} AND ${search.condition} AND ${filters.condition} ${collection}`;
    const recentColumn = isLibrary ? (view === 'rated' ? 'my_rating.created_at' : 'saved.saved_at') : 'r.created_at';
    const ordering = sort === 'title' ? 'LOWER(r.title), r.recipe_id'
      : sort === 'rating' ? ratingOrder('my_rating')
        : `${recentColumn} DESC, r.recipe_id DESC`;
    // Ordering fragments are allowlisted above; user text is always parameterized.
    const rowsSql = `${selectRecipe} ${filter} ORDER BY ${ordering} LIMIT ${limitParam} OFFSET ${offsetParam}`;

    const { total, page, pageCount, rows } = await paginateRecipeQuery(db, {
      rawPage: req.query.page,
      pageSize: PAGE_SIZE,
      countSql,
      rowsSql,
      params,
    });
    const stats = isLibrary ? await db.one(buildLibraryStatsQuery(), [userId]) : null;
    const viewerProfile = isLibrary
      ? await db.oneOrNone('SELECT avatar_url, display_name FROM users WHERE user_id = $1', [userId])
      : null;
    const destination = isLibrary ? {} : plannerDestination(req.query);
    const scheduleQuery = new URLSearchParams(destination).toString();
    const base = isLibrary ? '/my-recipes' : '/recipes';
    const link = (newPage, newView = view) => {
      const searchParams = new URLSearchParams({ ...(isLibrary ? { view: newView } : {}), q, sort, ...destination, ...filters.params, page: String(newPage) });
      return `${base}?${searchParams}`;
    };
    res.render('pages/recipes', {
      destination, scheduleQuery, isLibrary, isRated: isLibrary && view === 'rated', isSaved: isLibrary && view === 'saved',
      title: isLibrary ? 'My Recipes' : 'Recipes',
      recipes: rows.map((row, index) => ({ ...presentRecipe(row), position: (page - 1) * PAGE_SIZE + index + 1 })), stats, q, sort, view, base,
      userInitial: req.session.user.username.slice(0, 1).toUpperCase(),
      userAvatarUrl: safeAvatarUrl(viewerProfile?.avatar_url),
      userDisplayName: viewerProfile?.display_name || req.session.user.username,
      recentSort: sort === 'recent', titleSort: sort === 'title', ratingSort: sort === 'rating',
      hasSearch: Boolean(q), total, page, pageCount,
      levelOptions: filters.levelOptions, myTools: filters.myTools,
      hasFilters: Boolean(filters.level || filters.myTools),
      topics: [
        ['', 'All recipes'],
        ['pasta', 'Pasta'],
        ['chicken', 'Chicken'],
        ['beef', 'Beef'],
        ['fish', 'Seafood'],
        ['salad', 'Salads'],
        ['soup', 'Soups'],
        ['rice', 'Rice'],
        ['bread', 'Bread'],
        ['chocolate', 'Something sweet'],
      ].map(([query, label]) => ({
        label,
        active: q.toLowerCase() === query,
        url: `/recipes?${new URLSearchParams({ q: query, sort, ...destination, ...filters.params })}`,
      })),
      previousUrl: page > 1 ? link(page - 1) : null,
      nextUrl: page < pageCount ? link(page + 1) : null,
      savedUrl: link(1, 'saved'), ratedUrl: link(1, 'rated'),
      returnTo: link(page),
    });
  });

  registerDiscoverRoutes(router, { db, selectRecipe, renderCookDirectory });
  registerKitchenRoutes(router, { db, verifyCsrf, asyncRoute });
  registerImportRoutes(router, {
    db, verifyCsrf, asyncRoute,
    ...(readVideoRecipe ? { readVideo: readVideoRecipe } : {}),
  });
  router.get('/recipes', listRecipes(false));
  router.get('/my-recipes', listRecipes(true));
  router.post('/my-recipes/clear-unavailable', verifyCsrf, asyncRoute(async (req, res) => {
    await db.none(`DELETE FROM saved_recipes saved USING recipes r LEFT JOIN users u ON u.user_id = r.user_id
      WHERE saved.recipe_id = r.recipe_id AND saved.user_id = $1 AND NOT ${recipeVisibility}`,
    [req.session.user.user_id]);
    res.redirect(303, '/my-recipes');
  }));

  registerRecipeComposeRoutes(router, { db, verifyCsrf, loadRecipe, asyncRoute });
  router.get('/recipes/:recipeId/photo', asyncRoute((req, res) => sendRecipePhoto(db, req, res)));
  router.get('/recipes/:recipeId/schedule', loadRecipe, asyncRoute(async (req, res) => {
    const destination = plannerDestination(req.query);
    const date = destination.date || new Date().toLocaleDateString('en-CA');
    const range = period(date, 'month');
    const meals = await mealsBetween(db, req.session.user.user_id, date, date);
    const fragment = req.query.fragment === '1';
    res.render('pages/schedule-recipe', {
      ...(fragment && { layout: false }), fragment, title: 'Schedule recipe', recipe: req.recipe,
      ...range, date, selectedSlot: destination.slot,
      slots: slots.map(slot => ({ slot, meal: meals.find(meal => meal.slot === slot) })),
    });
  }));
  router.get('/recipes/:recipeId/cook', loadRecipe, asyncRoute((req, res) => renderCookMode(db, req, res)));

  registerPantryRoute(router, { db, verifyCsrf, detectIngredients, scanCooldownMs });
  router.get('/recipes/:recipeId', loadRecipe, asyncRoute((req, res) => renderDetail(req, res)));

  router.post('/recipes/:recipeId/save', verifyCsrf, loadRecipe, asyncRoute(async (req, res) => {
    const inserted = await db.oneOrNone(`INSERT INTO saved_recipes (user_id, recipe_id) VALUES ($1, $2)
      ON CONFLICT (user_id, recipe_id) DO NOTHING RETURNING recipe_id`, [req.session.user.user_id, req.recipeId]);
    if (inserted) {
      await notify(db, { userId: req.recipe.user_id, actorId: req.session.user.user_id, kind: 'save', recipeId: req.recipeId });
    }
    if (wantsJson(req)) return res.json({ isSaved: true });
    return res.redirect(303, localReturnTo(req.body?.returnTo, `/recipes/${req.recipeId}`));
  }));

  router.post('/recipes/:recipeId/unsave', verifyCsrf, asyncRoute(async (req, res) => {
    const userId = req.session.user.user_id;
    // Delete an existing bookmark first so owners turning private do not trap bookmarks,
    // while preventing unbookmarked hidden recipes from acting as an existence oracle.
    const deleted = await db.oneOrNone(
      'DELETE FROM saved_recipes WHERE user_id = $1 AND recipe_id = $2 RETURNING recipe_id',
      [userId, req.recipeId]
    );
    if (!deleted) {
      const visible = await db.oneOrNone(
        `SELECT r.recipe_id FROM recipes r LEFT JOIN users u ON u.user_id = r.user_id
         WHERE r.recipe_id = $2 AND ${recipeVisibility}`,
        [userId, req.recipeId]
      );
      if (!visible) {
        return renderError(req, res, { status: 404, title: 'Recipe not found', message: 'Recipe not found.' });
      }
    }
    if (wantsJson(req)) return res.json({ isSaved: false });
    return res.redirect(303, localReturnTo(req.body?.returnTo, `/recipes/${req.recipeId}`));
  }));

  router.post('/recipes/:recipeId/nutrition', verifyCsrf, loadRecipe, asyncRoute(async (req, res) => {
    if (req.recipe.user_id !== req.session.user.user_id) {
      return renderError(req, res, {
        status: 403,
        title: 'Forbidden',
        message: 'Only the recipe author can edit its nutrition.',
      });
    }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    let nutrition;
    try {
      nutrition = parseNutrition(body);
    } catch (error) {
      res.status(400);
      return renderDetail(req, res, {
        nutritionError: error.message,
        nutritionInputs: req.recipe.nutrients.map(field => ({
          ...field, value: typeof body[field.name] === 'string' ? body[field.name] : '',
        })),
      });
    }
    const updated = await db.oneOrNone(`UPDATE recipes SET calories = $1, protein_g = $2, carbs_g = $3, fat_g = $4
      WHERE recipe_id = $5 AND user_id = $6 RETURNING recipe_id`,
    [nutrition.calories, nutrition.protein_g, nutrition.carbs_g, nutrition.fat_g, req.recipeId, req.session.user.user_id]);
    if (!updated) {
      return renderError(req, res, { status: 404, title: 'Recipe not found', message: 'Recipe not found.' });
    }
    return res.redirect(303, `/recipes/${req.recipeId}#nutrition`);
  }));

  registerCommentRoutes(router, { db, verifyCsrf, loadRecipe, asyncRoute, renderDetail });
  registerSwapRoutes(router, { db, verifyCsrf, loadRecipe, asyncRoute, renderDetail });
  registerCookLogRoutes(router, { db, verifyCsrf, loadRecipe, asyncRoute });
  registerDifficultyRoutes(router, { db, verifyCsrf, loadRecipe, asyncRoute, renderError });

  // Rating + comparisons (#10)
  registerRatingRoutes(router, { db, loadRecipe, asyncRoute, verifyCsrf });

  router.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error instanceof SyntaxError && error.status === 400) {
      return renderError(req, res, { status: 400, title: 'Invalid request', message: 'Invalid request body.' });
    }
    console.error('Recipe request failed:', error.code || error.message);
    return renderError(req, res, {
      status: 500,
      title: 'Error',
      message: 'Unable to load or update recipes right now. Please try again.',
    });
  });
  return router;
}

module.exports = { createRecipeRouter };
