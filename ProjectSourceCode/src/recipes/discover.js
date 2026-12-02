const auth = require('../middleware/auth');
const { asyncRoute, parsePositiveInt32, renderError } = require('../lib/http');
const { presentRecipe } = require('./presentation');
const { recipeVisibility } = require('./visibility');

const FEED_SIZE = 6;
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

    const { view = 'discover', before } = req.query;
    const beforeId = before === undefined ? null : parsePositiveInt32(before);
    if (!['discover', 'following'].includes(view) || (before !== undefined && !beforeId)) {
      const message = 'This feed position is invalid. Open Discover to start again.';
      if (fragment) return res.status(400).json({ error: message });
      return renderError(req, res, { status: 400, title: 'Invalid feed position', message });
    }

    const following = view === 'following';
    const followFilter = following ? `AND EXISTS (
      SELECT 1 FROM follows WHERE follower_id = $1 AND following_id = r.user_id
    )` : '';
    const params = beforeId ? [req.session.user.user_id, beforeId] : [req.session.user.user_id];
    // Post IDs provide a stable cursor while recipes are added or removed.
    const rows = await db.any(`${selectRecipe}
      WHERE ${recipeVisibility} ${followFilter} ${beforeId ? 'AND r.recipe_id < $2' : ''}
      ORDER BY r.recipe_id DESC LIMIT ${FEED_SIZE + 1}`, params);
    const returnPage = discoverUrl(view, beforeId ? String(beforeId) : undefined);
    const recipes = rows.slice(0, FEED_SIZE).map(row => ({
      ...presentRecipe(row), returnTo: `${returnPage}#feed-recipe-${row.recipe_id}`,
    }));
    const nextUrl = rows.length > FEED_SIZE ? discoverUrl(view, recipes.at(-1).recipe_id) : null;
    res.locals.discoverActive = true;
    return res.render(fragment ? 'partials/discover-batch' : 'pages/discover', {
      ...(fragment ? { layout: false } : {}),
      title: 'Discover', recipes, nextUrl, following, continued: Boolean(beforeId),
      returnPage,
    });
  }));
}

module.exports = { registerDiscoverRoutes };
