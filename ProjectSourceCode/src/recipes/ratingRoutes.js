// Rating routes (#10). Plugged into the recipe router by registerRatingRoutes().
//
//   POST /recipes/:id/rate         pick a thumb -> start comparisons (or save if none)
//   GET  /recipes/:id/rate         "Which was better?" page
//   POST /recipes/:id/rate/answer  better | worse | skip -> next question or save
//
const { randomUUID } = require('node:crypto');
const {
  SENTIMENTS, parseSentiment, scoreFor, starsFromScore,
  startSearch, nextComparison, applyAnswer, skipSearch,
} = require('./rating');
const { presentRecipe } = require('./presentation');
const { recipeVisibility } = require('./visibility');

const maxComparisonsPerUser = 20;
const comparisonIdPattern = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;

function registerRatingRoutes(router, { db, loadRecipe, asyncRoute, verifyCsrf }) {
  const fail = (res, status, message) => res.status(status).render('pages/recipe-error', { message });

  // Renumber one thumb group 1..n (closes gaps) and recompute every score in it.
  async function rescoreGroup(t, userId, sentiment) {
    const rows = await t.any(`SELECT rating_id FROM ratings WHERE user_id = $1 AND sentiment = $2
      ORDER BY rank_position, created_at, rating_id`, [userId, sentiment]);
    for (const [index, row] of rows.entries()) {
      const score = scoreFor(sentiment, index + 1, rows.length);
      await t.none('UPDATE ratings SET rank_position = $1, score = $2, rating = $3 WHERE rating_id = $4',
        [index + 1, score, starsFromScore(score), row.rating_id]);
    }
  }

  function withRatingLock(userId, operation) {
    return db.tx(async t => {
      // Serialize this cook's ranking and comparison changes across app processes.
      await t.one('SELECT user_id FROM users WHERE user_id = $1 FOR NO KEY UPDATE', [userId]);
      return operation(t);
    });
  }

  // Insert directly above the saved anchor in its group, or at the bottom.
  async function saveRating(t, userId, recipeId, search) {
    const { sentiment } = search;
    const beforeRecipeId = search.list[search.low] ?? null;
    const old = await t.oneOrNone('SELECT sentiment FROM ratings WHERE user_id = $1 AND recipe_id = $2', [userId, recipeId]);
    await t.none('DELETE FROM ratings WHERE user_id = $1 AND recipe_id = $2', [userId, recipeId]);
    if (old?.sentiment && old.sentiment !== sentiment) await rescoreGroup(t, userId, old.sentiment);

    const anchor = beforeRecipeId === null ? null : await t.oneOrNone(`SELECT rank_position FROM ratings
      WHERE user_id = $1 AND recipe_id = $2 AND sentiment = $3`, [userId, beforeRecipeId, sentiment]);
    let rank;
    if (anchor) {
      rank = anchor.rank_position;
      await t.none(`UPDATE ratings SET rank_position = rank_position + 1
        WHERE user_id = $1 AND sentiment = $2 AND rank_position >= $3`, [userId, sentiment, rank]);
    } else {
      rank = (await t.one(`SELECT COALESCE(MAX(rank_position), 0) + 1 AS next FROM ratings
        WHERE user_id = $1 AND sentiment = $2`, [userId, sentiment])).next;
    }
    // rating/score are placeholders until rescoreGroup sets them.
    await t.none(`INSERT INTO ratings (recipe_id, user_id, rating, sentiment, rank_position, score)
      VALUES ($1, $2, 3, $3, $4, 5)`, [recipeId, userId, sentiment, rank]);
    await rescoreGroup(t, userId, sentiment);
  }

  const recipeUrl = req => `/recipes/${req.recipeId}`;
  const questionUrl = (req, id) => `${recipeUrl(req)}/rate?comparison=${id}`;
  const ratingDestination = (req, search) => search.returnToOnboarding ? '/onboarding/taste' : `${recipeUrl(req)}#rating`;

  function activeComparison(connection, req, lock = false) {
    const id = req.query.comparison;
    if (typeof id !== 'string' || !comparisonIdPattern.test(id)) return null;
    return connection.oneOrNone(`SELECT comparison_id, state, step FROM rating_comparisons
      WHERE comparison_id = $1 AND user_id = $2 AND recipe_id = $3 AND session_id = $4
        AND expires_at > statement_timestamp()${lock ? ' FOR UPDATE' : ''}`,
    [id, req.session.user.user_id, req.recipeId, req.sessionID]);
  }

  async function listRankedRecipes(t, userId, recipeId, sentiment) {
    const rows = await t.any(`SELECT ra.recipe_id FROM ratings ra
      JOIN recipes r ON r.recipe_id = ra.recipe_id
      LEFT JOIN users u ON u.user_id = r.user_id
      WHERE ra.user_id = $1 AND ra.sentiment = $2 AND ra.recipe_id <> $3 AND ${recipeVisibility}
      ORDER BY ra.rank_position, ra.rating_id`, [userId, sentiment, recipeId]);
    return rows.map(row => row.recipe_id);
  }

  function advanceComparison(req, step, updateSearch) {
    const userId = req.session.user.user_id;
    return withRatingLock(userId, async t => {
      const comparison = await activeComparison(t, req, true);
      if (!comparison) return recipeUrl(req);
      const id = comparison.comparison_id;
      if (comparison.step !== step) return questionUrl(req, id);
      const current = comparison.state;
      const list = await listRankedRecipes(t, userId, req.recipeId, current.sentiment);
      const knownIds = new Set(current.list);
      const retained = list.filter(id => knownIds.has(id));
      // Additions leave earlier answers valid. A reordered or missing recipe invalidates their bounds.
      const changed = retained.length !== current.list.length || retained.some((id, index) => id !== current.list[index]);
      const search = changed
        ? { ...current, list, ...startSearch(list.length), rankingsChanged: true }
        : updateSearch({ ...current, rankingsChanged: false });
      if (nextComparison(search) !== null) {
        await t.none('UPDATE rating_comparisons SET state = $1:json, step = step + 1 WHERE comparison_id = $2',
          [search, id]);
        return questionUrl(req, id);
      }
      // Save and consume in one transaction so failed saves leave the question available for retry.
      await saveRating(t, userId, req.recipeId, search);
      await t.none('DELETE FROM rating_comparisons WHERE comparison_id = $1', [id]);
      return ratingDestination(req, search);
    });
  }

  router.post('/recipes/:recipeId/rate', verifyCsrf, loadRecipe, asyncRoute(async (req, res) => {
    const userId = req.session.user.user_id;

    let sentiment;
    try {
      sentiment = parseSentiment(req.body.sentiment);
    } catch (error) {
      return fail(res, 400, error.message);
    }
    const destination = await withRatingLock(userId, async t => {
      // Only compare against recipes the user can still see, best to worst.
      const list = await listRankedRecipes(t, userId, req.recipeId, sentiment);
      const search = { sentiment, list, ...startSearch(list.length), returnToOnboarding: req.body.returnTo === '/onboarding/taste' };
      if (list.length === 0) {
        await saveRating(t, userId, req.recipeId, search);
        return ratingDestination(req, search);
      }

      await t.none(`DELETE FROM rating_comparisons WHERE comparison_id IN (
        SELECT comparison_id FROM rating_comparisons WHERE user_id = $1 AND expires_at > statement_timestamp()
        ORDER BY expires_at DESC, comparison_id OFFSET $2
      )`, [userId, maxComparisonsPerUser - 1]);
      const id = randomUUID();
      await t.none(`INSERT INTO rating_comparisons (comparison_id, user_id, recipe_id, session_id, state)
        VALUES ($1, $2, $3, $4, $5:json)`, [id, userId, req.recipeId, req.sessionID, search]);
      return questionUrl(req, id);
    });
    return res.redirect(303, destination);
  }));

  router.get('/recipes/:recipeId/rate', loadRecipe, asyncRoute(async (req, res) => {
    const comparison = await activeComparison(db, req);
    if (!comparison) return res.redirect(303, recipeUrl(req));
    const search = comparison.state;
    const otherId = search.list[nextComparison(search)];
    const otherRow = await db.oneOrNone(`SELECT r.*, u.username AS author FROM recipes r
      LEFT JOIN users u ON u.user_id = r.user_id
      WHERE r.recipe_id = $2 AND ${recipeVisibility}`, [req.session.user.user_id, otherId]);
    if (!otherRow) {
      // That recipe was deleted or hidden mid-search: drop it and start over.
      const destination = await advanceComparison(req, comparison.step, current => {
        const list = current.list.filter(id => id !== otherId);
        return { ...current, list, ...startSearch(list.length) };
      });
      return res.redirect(303, destination);
    }
    const questionsLeft = Math.ceil(Math.log2(search.high - search.low + 1));
    res.render('pages/rate', {
      recipe: req.recipe,
      backUrl: search.returnToOnboarding ? '/onboarding/taste' : recipeUrl(req),
      backLabel: search.returnToOnboarding ? 'taste profile' : req.recipe.title,
      comparisonId: comparison.comparison_id,
      comparisonStep: comparison.step,
      rankingsChanged: search.rankingsChanged,
      choices: [
        { answer: 'better', tag: 'Just tried', item: req.recipe },
        { answer: 'worse', tag: 'Rated before', item: presentRecipe(otherRow) },
      ],
      sentimentEmoji: SENTIMENTS[search.sentiment].emoji,
      sentimentLabel: SENTIMENTS[search.sentiment].label,
      questionsLeft, oneLeft: questionsLeft === 1,
    });
  }));

  router.post('/recipes/:recipeId/rate/answer', verifyCsrf, loadRecipe, asyncRoute(async (req, res) => {
    const { answer, step } = req.body;
    if (answer !== 'skip' && answer !== 'better' && answer !== 'worse') {
      return fail(res, 400, 'Pick which recipe was better, or skip.');
    }
    if (typeof step !== 'string' || !/^\d{1,9}$/.test(step)) return res.redirect(303, recipeUrl(req));
    const destination = await advanceComparison(req, Number(step), search => {
      const bounds = answer === 'skip' ? skipSearch(search) : applyAnswer(search, answer === 'better');
      return { ...search, ...bounds };
    });
    return res.redirect(303, destination);
  }));
}

module.exports = { registerRatingRoutes };
