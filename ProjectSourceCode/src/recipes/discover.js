const auth = require('../middleware/auth');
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

function registerDiscoverRoutes(router, { db, selectRecipe, asyncRoute }) {
  router.get(['/discover', '/discover/feed'], (req, res, next) => {
    // Existing /discover?q= links still open the cook directory.
    if (!isFragment(req) && Object.hasOwn(req.query, 'q')) return next('route');
    res.set('Cache-Control', 'no-store');
    if (isFragment(req) && !req.session.user) {
      return res.status(401).send('Sign in to keep browsing recipes.');
    }
    return auth(req, res, next);
  }, asyncRoute(async (req, res) => {
    const { view = 'discover', before } = req.query;
    const fragment = isFragment(req);
    if (!['discover', 'following'].includes(view) || (before !== undefined
      && (typeof before !== 'string' || !/^[1-9]\d{0,9}$/.test(before) || Number(before) > 2147483647))) {
      const message = 'This feed position is invalid. Open Discover to start again.';
      if (fragment) return res.status(400).send(message);
      return res.status(400).render('pages/recipe-error', { message });
    }

    const following = view === 'following';
    const followFilter = following ? `AND EXISTS (
      SELECT 1 FROM follows WHERE follower_id = $1 AND following_id = r.user_id
    )` : '';
    // Post IDs provide a stable cursor while recipes are added or removed.
    const rows = await db.any(`${selectRecipe}
      WHERE ${recipeVisibility} ${followFilter} ${before ? 'AND r.recipe_id < $2' : ''}
      ORDER BY r.recipe_id DESC LIMIT ${FEED_SIZE + 1}`,
    before ? [req.session.user.user_id, Number(before)] : [req.session.user.user_id]);
    const returnPage = discoverUrl(view, before);
    const recipes = rows.slice(0, FEED_SIZE).map(row => ({
      ...presentRecipe(row), returnTo: `${returnPage}#feed-recipe-${row.recipe_id}`,
    }));
    const nextUrl = rows.length > FEED_SIZE ? discoverUrl(view, recipes.at(-1).recipe_id) : null;
    res.locals.discoverActive = true;
    return res.render(fragment ? 'partials/discover-batch' : 'pages/discover', {
      ...(fragment ? { layout: false } : {}),
      title: 'Discover', recipes, nextUrl, following, continued: Boolean(before),
      returnPage,
    });
  }));
}

module.exports = { registerDiscoverRoutes };
