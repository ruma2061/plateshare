// Difficulty votes for user-posted recipes. The author picks a level when posting, but that's
// only a guess: once enough people who actually made it vote, their average decides.
// Built-in PlateShare recipes keep their set level and don't take votes.
const { SKILL_LEVELS, skillLabel } = require('./kitchen');

const VOTES_NEEDED = 3;
const LEVEL_NUMBER = { beginner: 1, intermediate: 2, advanced: 3 };
const NUMBER_LEVEL = { 1: 'beginner', 2: 'intermediate', 3: 'advanced' };

// What the recipe page shows under "Made it?". recipe: the row from loadRecipe.
async function loadDifficultyPanel(db, viewerId, recipe, timesCooked) {
  if (recipe.user_id == null) return null;
  const summary = await db.one(`SELECT COUNT(*)::int AS votes,
      (SELECT level FROM difficulty_votes WHERE recipe_id = $1 AND user_id = $2) AS mine
    FROM difficulty_votes WHERE recipe_id = $1`, [recipe.recipe_id, viewerId]);
  const isAuthor = recipe.user_id === viewerId;
  const myLevel = summary.mine ? NUMBER_LEVEL[summary.mine] : null;
  return {
    votes: summary.votes,
    votesLeft: Math.max(0, VOTES_NEEDED - summary.votes),
    settled: Boolean(recipe.voted_level),
    votedLevel: recipe.voted_level,
    votedLabel: skillLabel(recipe.voted_level),
    authorLabel: skillLabel(recipe.skill_level),
    isAuthor,
    canVote: !isAuthor && timesCooked > 0,
    needsToCook: !isAuthor && !timesCooked,
    myLabel: skillLabel(myLevel),
    options: SKILL_LEVELS.map(({ value, label }) => ({ value, label, chosen: value === myLevel })),
  };
}

function registerDifficultyRoutes(router, { db, verifyCsrf, loadRecipe, asyncRoute, renderError }) {
  router.post('/recipes/:recipeId/difficulty', verifyCsrf, loadRecipe, asyncRoute(async (req, res) => {
    const userId = req.session.user.user_id;
    const recipe = req.recipeRecord;
    const level = LEVEL_NUMBER[req.body.level];
    const back = req.body.from === 'cook' ? `/recipes/${req.recipeId}/cook` : `/recipes/${req.recipeId}`;
    const refuse = (status, message) => renderError(req, res, { status, title: 'Can’t vote on this', message });

    if (!level) return refuse(400, 'Pick beginner, intermediate, or advanced.');
    if (recipe.user_id == null) return refuse(400, 'PlateShare recipes already have a set level.');
    if (recipe.user_id === userId) return refuse(403, 'Other cooks decide how hard your recipe is.');
    const cooked = await db.oneOrNone('SELECT 1 FROM cook_logs WHERE user_id = $1 AND recipe_id = $2 LIMIT 1',
      [userId, req.recipeId]);
    if (!cooked) return refuse(403, 'Log that you made this recipe before voting on how hard it was.');

    await db.none(`INSERT INTO difficulty_votes (recipe_id, user_id, level) VALUES ($1, $2, $3)
      ON CONFLICT (recipe_id, user_id) DO UPDATE SET level = EXCLUDED.level, created_at = CURRENT_TIMESTAMP`,
    [req.recipeId, userId, level]);
    return res.redirect(303, `${back}?voted=1#made-it`);
  }));
}

module.exports = { VOTES_NEEDED, loadDifficultyPanel, registerDifficultyRoutes };
