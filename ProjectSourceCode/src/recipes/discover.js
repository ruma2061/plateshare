const auth = require('../middleware/auth');
const { asyncRoute, parsePositiveInt32, renderError } = require('../lib/http');
const { presentRecipe } = require('./presentation');
const { recipeVisibility } = require('./visibility');
const { newSeed, validSeed, rankFeed, tasteIngredients, reasonText } = require('./feed');

const FEED_SIZE = 6;
const PAGE_PATTERN = /^[1-9][0-9]{0,2}$/;
const isFragment = req => /^\/discover\/feed\/?$/i.test(req.path);

function discoverUrl(view, before) {
  const params = new URLSearchParams();
  if (view === 'following') params.set('view', view);
  if (before) params.set('before', before);
  return '/discover' + (params.size ? '?' + params : '');
}

function registerDiscoverRoutes(router, { db, selectRecipe, renderCookDirectory }) {
  router.get(['/discover', '/discover/feed'], (req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    if (isFragment(req) && !req.session?.user) {
      return res.status(401).json({ error: 'Sign in to keep browsing recipes.' });
    }
    return auth(req, res, next);
  }, asyncRoute(async (req, res, next) => {
    const fragment = isFragment(req);
    // Existing /discover?q= links open the cook directory directly without route fallthrough.
    if (!fragment && Object.hasOwn(req.query, 'q')) {
      if (typeof renderCookDirectory === 'function') {
        return renderCookDirectory(req, res, next);
      }
      return next('route');
    }

    const { view = 'discover', before, seed, page } = req.query;
    const beforeId = before === undefined ? null : parsePositiveInt32(before);
    const badSeed = seed !== undefined && !validSeed(seed);
    const badPage = page !== undefined && (typeof page !== 'string' || !PAGE_PATTERN.test(page));
    if (!['discover', 'following'].includes(view) || (before !== undefined && !beforeId) || badSeed || badPage) {
      const message = 'This feed position is invalid. Open Discover to start again.';
      if (fragment) return res.status(400).json({ error: message });
      return renderError(req, res, { status: 400, title: 'Invalid feed position', message });
    }

    const viewerId = req.session.user.user_id;
    const following = view === 'following';
    let recipes, nextUrl, returnPage, continued, topUrl;

    if (following || beforeId) {
      // Following (and old ?before= links) stay newest first.
      const followFilter = following ? `AND EXISTS (
        SELECT 1 FROM follows WHERE follower_id = $1 AND following_id = r.user_id
      )` : '';
      const params = beforeId ? [viewerId, beforeId] : [viewerId];
      // Post IDs provide a stable cursor while recipes are added or removed.
      const rows = await db.any(`${selectRecipe}
        WHERE ${recipeVisibility} ${followFilter} ${beforeId ? 'AND r.recipe_id < $2' : ''}
        ORDER BY r.recipe_id DESC LIMIT ${FEED_SIZE + 1}`, params);
      returnPage = discoverUrl(view, beforeId ? String(beforeId) : undefined);
      recipes = rows.slice(0, FEED_SIZE).map(row => ({
        ...presentRecipe(row), returnTo: `${returnPage}#feed-recipe-${row.recipe_id}`,
      }));
      nextUrl = rows.length > FEED_SIZE ? discoverUrl(view, recipes.at(-1).recipe_id) : null;
      continued = Boolean(beforeId);
      topUrl = discoverUrl(view);
    } else {
      // "For you": ranked once per visit, then kept in the session so Load more never repeats
      // or skips, even if you save or rate things while scrolling. A new visit gets a new seed.
      const feedSeed = seed || newSeed();
      let ranked = req.session.discoverFeed;
      if (!ranked || ranked.seed !== feedSeed || ranked.viewerId !== viewerId) {
        ranked = { ...await rankFeed(db, viewerId, feedSeed), viewerId };
        req.session.discoverFeed = ranked;
      }
      const pageNumber = page ? Number(page) : 1;
      const start = (pageNumber - 1) * FEED_SIZE;
      const ids = ranked.ids.slice(start, start + FEED_SIZE);
      const codes = new Map(ids.map((id, i) => [id, ranked.reasons[start + i]]));
      const rows = ids.length ? await db.any(`${selectRecipe}
        WHERE r.recipe_id = ANY($2) AND ${recipeVisibility}`, [viewerId, ids]) : [];
      const byId = new Map(rows.map(row => [row.recipe_id, row]));
      const tasteIds = ids.filter(id => codes.get(id) === 't' && byId.has(id));
      const liked = await tasteIngredients(db, viewerId, tasteIds);
      topUrl = `/discover?seed=${feedSeed}`;
      returnPage = pageNumber > 1 ? `${topUrl}&page=${pageNumber}` : topUrl;
      recipes = ids.filter(id => byId.has(id)).map(id => {
        const recipe = presentRecipe(byId.get(id));
        return {
          ...recipe,
          reason: reasonText(codes.get(id), recipe, liked.get(id)),
          returnTo: `${returnPage}#feed-recipe-${id}`,
        };
      });
      nextUrl = start + FEED_SIZE < ranked.ids.length ? `${topUrl}&page=${pageNumber + 1}` : null;
      continued = pageNumber > 1;
    }

    res.locals.discoverActive = true;
    return res.render(fragment ? 'partials/discover-batch' : 'pages/discover', {
      ...(fragment ? { layout: false } : {}),
      title: 'Discover', recipes, nextUrl, following, continued, topUrl,
      returnPage,
    });
  }));
}

module.exports = { registerDiscoverRoutes };
