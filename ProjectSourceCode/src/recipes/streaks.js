// "I made this" logs, cooking streaks, and badges.
const { loadDifficultyPanel } = require('./difficulty');
const TIME_ZONE = process.env.APP_TIMEZONE || 'America/Denver';
const DAY_MS = 86400000;

// Today's date in the app's time zone as YYYY-MM-DD, so a streak doesn't break at 5pm UTC.
function todayIn(timeZone = TIME_ZONE, now = new Date()) {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

const dayNumber = iso => Math.round(Date.parse(`${iso}T00:00:00Z`) / DAY_MS);

// days: distinct YYYY-MM-DD strings. A streak is still alive if you cooked today or yesterday.
function computeStreaks(days, today) {
  const numbers = [...new Set(days)].map(dayNumber).filter(Number.isFinite).sort((a, b) => b - a);
  let best = 0;
  let run = 0;
  for (let i = 0; i < numbers.length; i += 1) {
    run = i > 0 && numbers[i - 1] - numbers[i] === 1 ? run + 1 : 1;
    best = Math.max(best, run);
  }
  let current = 0;
  const todayNumber = dayNumber(today);
  if (numbers.length && todayNumber - numbers[0] <= 1) {
    current = 1;
    while (current < numbers.length && numbers[current - 1] - numbers[current] === 1) current += 1;
  }
  return { current, best };
}

const BADGES = [
  { slug: 'first-dish', icon: '🍳', name: 'First dish', goal: 1, stat: 'cooks', how: 'Log your first cooked recipe.' },
  { slug: 'on-a-roll', icon: '🔥', name: 'On a roll', goal: 3, stat: 'bestStreak', how: 'Cook 3 days in a row.' },
  { slug: 'week-streak', icon: '📅', name: 'Full week', goal: 7, stat: 'bestStreak', how: 'Cook 7 days in a row.' },
  { slug: 'habit', icon: '🏆', name: 'Kitchen habit', goal: 30, stat: 'bestStreak', how: 'Cook 30 days in a row.' },
  { slug: 'ten-recipes', icon: '📖', name: 'Ten down', goal: 10, stat: 'recipes', how: 'Cook 10 different recipes.' },
  { slug: 'world-tour', icon: '🌍', name: 'World tour', goal: 5, stat: 'cuisines', how: 'Cook recipes from 5 different cuisines.' },
  { slug: 'baker', icon: '🥖', name: 'Baker', goal: 3, stat: 'ovenRecipes', how: 'Cook 3 recipes that use the oven.' },
  { slug: 'big-leagues', icon: '⛰️', name: 'Big leagues', goal: 1, stat: 'advancedRecipes', how: 'Cook an advanced recipe.' },
  { slug: 'swap-helper', icon: '🔄', name: 'Swap helper', goal: 3, stat: 'helpfulVotes', how: 'Get 3 helpful votes on ingredient swaps you suggested.' },
];
const BADGE_SLUGS = new Set(BADGES.map(badge => badge.slug));

async function loadCookStats(db, userId, today = todayIn()) {
  const [days, counts] = await Promise.all([
    db.any(`SELECT DISTINCT TO_CHAR(cooked_on, 'YYYY-MM-DD') AS day FROM cook_logs WHERE user_id = $1`, [userId]),
    db.one(`SELECT
        (SELECT COUNT(*)::int FROM cook_logs WHERE user_id = $1) AS cooks,
        (SELECT COUNT(DISTINCT recipe_id)::int FROM cook_logs WHERE user_id = $1) AS recipes,
        (SELECT COUNT(DISTINCT LOWER(TRIM(r.cuisine)))::int FROM cook_logs l JOIN recipes r ON r.recipe_id = l.recipe_id
          WHERE l.user_id = $1 AND NULLIF(TRIM(r.cuisine), '') IS NOT NULL) AS cuisines,
        (SELECT COUNT(DISTINCT l.recipe_id)::int FROM cook_logs l
          JOIN recipe_tools rt ON rt.recipe_id = l.recipe_id
          JOIN kitchen_tools t ON t.tool_id = rt.tool_id AND t.slug = 'oven'
          WHERE l.user_id = $1) AS oven_recipes,
        (SELECT COUNT(DISTINCT l.recipe_id)::int FROM cook_logs l JOIN recipes r ON r.recipe_id = l.recipe_id
          WHERE l.user_id = $1 AND r.user_id IS DISTINCT FROM $1
            AND CASE WHEN r.user_id IS NULL THEN r.skill_level ELSE r.voted_level END = 'advanced') AS advanced_recipes,
        (SELECT COUNT(*)::int FROM ingredient_swap_votes v JOIN ingredient_swaps s ON s.swap_id = v.swap_id
          WHERE s.submitted_by = $1 AND v.user_id <> $1) AS helpful_votes`, [userId]),
  ]);
  const streaks = computeStreaks(days.map(row => row.day), today);
  return {
    cooks: counts.cooks,
    recipes: counts.recipes,
    cuisines: counts.cuisines,
    ovenRecipes: counts.oven_recipes,
    advancedRecipes: counts.advanced_recipes,
    helpfulVotes: counts.helpful_votes,
    currentStreak: streaks.current,
    bestStreak: streaks.best,
    cookedToday: days.some(row => row.day === today),
  };
}

function badgesFor(stats) {
  return BADGES.map(badge => {
    const value = stats[badge.stat] || 0;
    return {
      ...badge,
      earned: value >= badge.goal,
      progress: `${Math.min(value, badge.goal)} of ${badge.goal}`,
    };
  });
}

const earnedSlugs = stats => badgesFor(stats).filter(badge => badge.earned).map(badge => badge.slug);

// Turn ?badges=a,b from the redirect into badge objects. Only real badges the person has count.
function newBadgesFromQuery(value, stats) {
  if (typeof value !== 'string' || !stats) return [];
  const earned = new Set(earnedSlugs(stats));
  const wanted = new Set(value.split(',').filter(slug => BADGE_SLUGS.has(slug) && earned.has(slug)));
  return BADGES.filter(badge => wanted.has(badge.slug));
}

const streakLabel = days => `${days}-day streak`;

// What the recipe page and cook mode show in the "Made it?" box.
async function loadCookPanel(db, userId, recipeId, query = {}, recipe = null) {
  const today = todayIn();
  const [stats, mine] = await Promise.all([
    loadCookStats(db, userId, today),
    db.one(`SELECT COUNT(*)::int AS times,
        COALESCE(BOOL_OR(cooked_on = $3::date), FALSE) AS today
      FROM cook_logs WHERE user_id = $1 AND recipe_id = $2`, [userId, recipeId, today]),
  ]);
  return {
    timesCooked: mine.times,
    timesCookedLabel: mine.times === 1 ? 'once' : `${mine.times} times`,
    cookedThisToday: mine.today,
    currentStreak: stats.currentStreak,
    streakText: stats.currentStreak ? streakLabel(stats.currentStreak) : null,
    justCooked: query.cooked === '1' && mine.today,
    newBadges: query.cooked === '1' ? newBadgesFromQuery(query.badges, stats) : [],
    justVoted: query.voted === '1',
    difficulty: recipe ? await loadDifficultyPanel(db, userId, recipe, mine.times) : null,
  };
}

function registerCookLogRoutes(router, { db, verifyCsrf, loadRecipe, asyncRoute }) {
  const destination = (req, extra = '') => {
    const base = req.body.from === 'cook' ? `/recipes/${req.recipeId}/cook` : `/recipes/${req.recipeId}`;
    return `${base}${extra}#made-it`;
  };

  router.post('/recipes/:recipeId/cooked', verifyCsrf, loadRecipe, asyncRoute(async (req, res) => {
    const userId = req.session.user.user_id;
    const today = todayIn();
    const before = new Set(earnedSlugs(await loadCookStats(db, userId, today)));
    await db.none(`INSERT INTO cook_logs (user_id, recipe_id, cooked_on) VALUES ($1, $2, $3::date)
      ON CONFLICT (user_id, recipe_id, cooked_on) DO NOTHING`, [userId, req.recipeId, today]);
    const fresh = earnedSlugs(await loadCookStats(db, userId, today)).filter(slug => !before.has(slug));
    const params = new URLSearchParams({ cooked: '1' });
    if (fresh.length) params.set('badges', fresh.join(','));
    return res.redirect(303, destination(req, `?${params}`));
  }));

  router.post('/recipes/:recipeId/cooked/undo', verifyCsrf, loadRecipe, asyncRoute(async (req, res) => {
    await db.none('DELETE FROM cook_logs WHERE user_id = $1 AND recipe_id = $2 AND cooked_on = $3::date',
      [req.session.user.user_id, req.recipeId, todayIn()]);
    return res.redirect(303, destination(req));
  }));
}

module.exports = {
  BADGES, todayIn, computeStreaks, loadCookStats, badgesFor, newBadgesFromQuery, loadCookPanel,
  registerCookLogRoutes, streakLabel,
};
