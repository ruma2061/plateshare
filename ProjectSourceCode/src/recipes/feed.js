// The Discover "For you" ranking.
//
// Every visible recipe gets a score for the person looking at it:
//   taste     ingredients shared with recipes you liked, saved, or cooked (rare ingredients count more)
//   category  how you've rated that kind of dish (desserts, pasta, ...)
//   follow    it's from a cook you follow
//   fresh     a cook posted it in the last two weeks
//   popular   lots of saves, ratings, and comments, and good scores
//   surprise  a little randomness, different each visit, so the feed doesn't go stale
// Recipes you've already rated or saved, and your own, drop to the end.
// Then the list is reshuffled lightly so the same kind of dish doesn't show up three times in a row.
const crypto = require('crypto');
const { classifyRecipe } = require('./presentation');
const { recipeVisibility } = require('./visibility');

const WEIGHTS = { taste: 2, category: 2.5, follow: 2, fresh: 1.5, popular: 0.45, quality: 0.5, surprise: 1.3 };
const SEEN_PENALTY = 10;
const FRESH_DAYS = 14;
const MAX_RANKED = 300;
const SEED_PATTERN = /^[a-f0-9]{8}$/;

const newSeed = () => crypto.randomBytes(4).toString('hex');
const validSeed = value => typeof value === 'string' && SEED_PATTERN.test(value);

// Same seed + recipe always gives the same number, so a feed can be rebuilt in the same order.
function surprise(seed, recipeId) {
  return crypto.createHash('sha1').update(`${seed}:${recipeId}`).digest().readUInt32BE(0) / 0xffffffff;
}

// Your signals: +1 for recipes you liked, saved, or cooked; -1 for ones you disliked.
const SIGNALS_SQL = `
  SELECT recipe_id, CASE
      WHEN sentiment = 'dislike' OR score < 4 OR (score IS NULL AND rating <= 2) THEN -1
      WHEN sentiment = 'like' OR score >= 7 OR (score IS NULL AND rating >= 4) THEN 1
      ELSE 0 END AS w
    FROM ratings WHERE user_id = $1
  UNION ALL SELECT recipe_id, 1 FROM saved_recipes WHERE user_id = $1
  UNION ALL SELECT recipe_id, 1 FROM cook_logs WHERE user_id = $1`;

const INGREDIENT_PREFS_SQL = `
  signals AS (${SIGNALS_SQL}),
  pref AS (
    SELECT ri.ingredient_id, SUM(s.w)::float AS w
    FROM signals s JOIN recipe_ingredients ri ON ri.recipe_id = s.recipe_id
    WHERE s.w <> 0 GROUP BY ri.ingredient_id),
  df AS (SELECT ingredient_id, COUNT(*)::float AS n FROM recipe_ingredients GROUP BY ingredient_id),
  total AS (SELECT GREATEST(COUNT(*), 1)::float AS n FROM recipes)`;

const CANDIDATES_SQL = `
  WITH ${INGREDIENT_PREFS_SQL},
  sizes AS (SELECT recipe_id, COUNT(*)::float AS n FROM recipe_ingredients GROUP BY recipe_id),
  taste AS (
    SELECT ri.recipe_id, SUM(p.w * LN(total.n / df.n)) / SQRT(MAX(sizes.n)) AS score
    FROM recipe_ingredients ri
    JOIN pref p ON p.ingredient_id = ri.ingredient_id
    JOIN df ON df.ingredient_id = ri.ingredient_id
    JOIN sizes ON sizes.recipe_id = ri.recipe_id
    CROSS JOIN total
    GROUP BY ri.recipe_id),
  saves AS (SELECT recipe_id, COUNT(*)::int AS n FROM saved_recipes GROUP BY recipe_id),
  rated AS (SELECT recipe_id, COUNT(*)::int AS n, AVG(score)::float AS avg_score FROM ratings GROUP BY recipe_id),
  comments AS (SELECT recipe_id, COUNT(*)::int AS n FROM recipe_comments GROUP BY recipe_id)
  SELECT r.recipe_id, r.title, r.cuisine, r.recipe_type, u.username,
    (r.user_id = $1) AS is_mine,
    (my_rating.recipe_id IS NOT NULL OR my_save.recipe_id IS NOT NULL) AS seen,
    EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = $1 AND f.following_id = r.user_id) AS followed,
    CASE WHEN r.recipe_type = 'user'
      THEN EXTRACT(EPOCH FROM (LOCALTIMESTAMP - r.created_at)) / 86400 END AS age_days,
    COALESCE(saves.n, 0) + COALESCE(rated.n, 0) + COALESCE(comments.n, 0) AS engagement,
    rated.n AS rating_count, rated.avg_score,
    COALESCE(taste.score, 0) AS taste
  FROM recipes r
  LEFT JOIN users u ON u.user_id = r.user_id
  LEFT JOIN ratings my_rating ON my_rating.recipe_id = r.recipe_id AND my_rating.user_id = $1
  LEFT JOIN saved_recipes my_save ON my_save.recipe_id = r.recipe_id AND my_save.user_id = $1
  LEFT JOIN taste ON taste.recipe_id = r.recipe_id
  LEFT JOIN saves ON saves.recipe_id = r.recipe_id
  LEFT JOIN rated ON rated.recipe_id = r.recipe_id
  LEFT JOIN comments ON comments.recipe_id = r.recipe_id
  WHERE ${recipeVisibility}`;

function scoreCandidates(rows, signals, seed) {
  // How you feel about each kind of dish, from -1 to 1.
  const categoryOf = new Map(rows.map(row => [row.recipe_id, classifyRecipe(row)]));
  const categoryVotes = new Map();
  let signalWeight = 0;
  for (const { recipe_id: id, w } of signals) {
    const category = categoryOf.get(id);
    if (!category || !w) continue;
    categoryVotes.set(category, (categoryVotes.get(category) || 0) + w);
    signalWeight += Math.abs(w);
  }
  const maxTaste = Math.max(0, ...rows.map(row => Math.abs(Number(row.taste)))) || 1;

  return rows.map(row => {
    const category = categoryOf.get(row.recipe_id);
    const age = row.age_days == null ? null : Number(row.age_days);
    const parts = {
      taste: (Number(row.taste) / maxTaste) * WEIGHTS.taste,
      category: signalWeight ? ((categoryVotes.get(category) || 0) / (signalWeight + 6)) * WEIGHTS.category : 0,
      follow: row.followed && !row.is_mine ? WEIGHTS.follow : 0,
      fresh: age != null && age < FRESH_DAYS ? (1 - age / FRESH_DAYS) * WEIGHTS.fresh : 0,
      popular: Math.log1p(Number(row.engagement)) * WEIGHTS.popular
        + (row.rating_count >= 2 && row.avg_score != null ? ((Number(row.avg_score) - 5) / 5) * WEIGHTS.quality : 0),
      surprise: surprise(seed, row.recipe_id) * WEIGHTS.surprise,
    };
    const seen = row.seen || row.is_mine;
    const score = Object.values(parts).reduce((sum, value) => sum + value, 0) - (seen ? SEEN_PENALTY : 0);
    return { id: row.recipe_id, category, parts, score, seen, username: row.username };
  });
}

// Pick in score order, but nudge a dish down if the last few picks were the same kind.
function diversify(scored, window = 12, penalty = 1.1) {
  const pool = [...scored].sort((a, b) => b.score - a.score || b.id - a.id);
  const picked = [];
  while (pool.length) {
    const recent = picked.slice(-4).map(item => item.category);
    let best = 0;
    let bestValue = -Infinity;
    for (let i = 0; i < Math.min(window, pool.length); i += 1) {
      const repeats = recent.filter(category => category === pool[i].category).length;
      const value = pool[i].score - repeats * penalty;
      if (value > bestValue) { best = i; bestValue = value; }
    }
    picked.push(pool.splice(best, 1)[0]);
  }
  return picked;
}

// One letter per recipe for why it's in your feed. Kept short so it fits in the session.
function reasonCode(item) {
  if (item.seen) return '-';
  const { parts } = item;
  if (parts.follow) return 'f';
  // Whichever reason added the most to the score, if it added enough to mention.
  const minimum = { t: 0.4, c: 0.35, n: 0.5, p: 0.6 };
  const best = [['t', parts.taste], ['c', parts.category], ['n', parts.fresh], ['p', parts.popular]]
    .filter(([code, value]) => value >= minimum[code])
    .sort((a, b) => b[1] - a[1])[0];
  return best ? best[0] : '-';
}

async function rankFeed(db, viewerId, seed) {
  const [rows, signals] = await Promise.all([
    db.any(CANDIDATES_SQL, [viewerId]),
    db.any(SIGNALS_SQL, [viewerId]),
  ]);
  const ranked = diversify(scoreCandidates(rows, signals, seed)).slice(0, MAX_RANKED);
  return { seed, ids: ranked.map(item => item.id), reasons: ranked.map(reasonCode).join('') };
}

// The ingredients that made a recipe match your taste, best first. Only distinctive ones
// (in at most 5% of recipes) are worth naming: "has cocoa", not "has sugar".
async function tasteIngredients(db, viewerId, recipeIds) {
  if (!recipeIds.length) return new Map();
  const rows = await db.any(`
    WITH ${INGREDIENT_PREFS_SQL}
    SELECT ri.recipe_id, i.name, p.w * LN(total.n / df.n) AS weight
    FROM recipe_ingredients ri
    JOIN pref p ON p.ingredient_id = ri.ingredient_id AND p.w > 0
    JOIN df ON df.ingredient_id = ri.ingredient_id
    JOIN ingredients i ON i.ingredient_id = ri.ingredient_id
    CROSS JOIN total
    WHERE ri.recipe_id = ANY($2) AND df.n <= GREATEST(2, total.n * 0.05)
    ORDER BY ri.recipe_id, weight DESC, i.name`, [viewerId, recipeIds]);
  const byRecipe = new Map();
  for (const row of rows) {
    const list = byRecipe.get(row.recipe_id) || [];
    if (list.length < 2) list.push(row.name);
    byRecipe.set(row.recipe_id, list);
  }
  return byRecipe;
}

function reasonText(code, recipe, ingredients = []) {
  switch (code) {
    case 'f': return recipe.author ? `From @${recipe.author}, who you follow` : 'From a cook you follow';
    case 'n': return 'New this week';
    case 't': return ingredients.length
      ? `Has ${ingredients.join(' and ')}, like recipes you’ve enjoyed`
      : 'Similar to recipes you’ve enjoyed';
    case 'c': return `Because you like ${recipe.categoryName.toLowerCase()}`;
    case 'p': return 'Popular on PlateShare';
    default: return null;
  }
}

module.exports = {
  WEIGHTS, newSeed, validSeed, surprise, scoreCandidates, diversify, reasonCode, rankFeed,
  tasteIngredients, reasonText,
};
