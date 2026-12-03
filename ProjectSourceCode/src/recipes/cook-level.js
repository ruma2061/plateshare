// Kitchen rank on the profile. Every different recipe you cook earns points (harder ones
// earn more), and points move you up the kitchen crew: from Dishwasher to Executive Chef.
// The top spots also need some advanced recipes, so you can't get there on toast alone.
const { SKILL_LEVELS } = require('./kitchen');
const { buildVisibilityClause } = require('./visibility');

const POINTS = { beginner: 2, intermediate: 5, advanced: 10, unrated: 2 };

const RANKS = [
  { title: 'Dishwasher', icon: '🧽', points: 0, advanced: 0, blurb: 'Everyone starts at the sink.' },
  { title: 'Prep Cook', icon: '🔪', points: 10, advanced: 0, blurb: 'Knows their way around a cutting board.' },
  { title: 'Line Cook', icon: '🍳', points: 40, advanced: 0, blurb: 'Can hold down a station on a busy night.' },
  { title: 'Sous Chef', icon: '🥘', points: 100, advanced: 2, blurb: 'Runs the kitchen when the chef steps out.' },
  { title: 'Head Chef', icon: '🧑‍🍳', points: 250, advanced: 5, blurb: 'Their kitchen, their rules.' },
  { title: 'Executive Chef', icon: '⭐', points: 500, advanced: 12, blurb: 'Has cooked a bit of everything, and the hard stuff too.' },
];

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// made: { beginner, intermediate, advanced, unrated } counts of different recipes cooked.
function kitchenRank(made) {
  const points = Object.entries(POINTS).reduce((sum, [level, value]) => sum + (made[level] || 0) * value, 0);
  const advanced = made.advanced || 0;
  let index = 0;
  RANKS.forEach((rank, i) => { if (points >= rank.points && advanced >= rank.advanced) index = i; });
  const rank = RANKS[index];
  const next = RANKS[index + 1] || null;

  let nextStep = null;
  if (next) {
    const pointsLeft = Math.max(0, next.points - points);
    const advancedLeft = Math.max(0, next.advanced - advanced);
    const needs = [];
    if (pointsLeft) needs.push(plural(pointsLeft, 'more point'));
    if (advancedLeft) needs.push(plural(advancedLeft, 'more advanced recipe'));
    // How far along the way from this rank to the next, for the bar. Points and advanced
    // recipes both count, so the bar is only full when both are done.
    const pointShare = Math.min(1, (points - rank.points) / (next.points - rank.points));
    const advancedShare = next.advanced ? Math.min(1, advanced / next.advanced) : 1;
    nextStep = {
      title: next.title,
      icon: next.icon,
      needs: needs.join(' and '),
      percent: Math.floor(Math.min(pointShare, advancedShare) * 100),
    };
  }
  return { title: rank.title, icon: rank.icon, blurb: rank.blurb, rank: index, points, next: nextStep };
}

// Anti-farming rules:
//  - Your own recipes earn nothing (they still show in "Recently made").
//  - Recipes other cooks posted earn by the level people who made them voted on. Until enough
//    votes come in they count as "unverified" (2 points), whatever the author picked.
//  - Only your first 3 new recipes each day earn points, so tapping "I made this" on 50
//    recipes in one night doesn't do anything.
const DAILY_NEW = 3;

// cooks: one per different recipe, { level, firstDay }. level is beginner / intermediate /
// advanced / unrated, or 'own' for your own recipe.
function pointsFromCooks(cooks) {
  const counted = { beginner: 0, intermediate: 0, advanced: 0, unrated: 0 };
  let own = 0;
  let overLimit = 0;
  const byDay = new Map();
  for (const cook of cooks) {
    if (cook.level === 'own') { own += 1; continue; }
    if (!byDay.has(cook.firstDay)) byDay.set(cook.firstDay, []);
    byDay.get(cook.firstDay).push(cook);
  }
  for (const day of byDay.values()) {
    // If you went over the limit on a day, your best 3 that day count.
    day.sort((a, b) => POINTS[b.level] - POINTS[a.level]);
    day.forEach((cook, i) => { if (i < DAILY_NEW) counted[cook.level] += 1; else overLimit += 1; });
  }
  return { counted, own, overLimit };
}

// Only recipes the viewer is allowed to see are counted or listed, so a private
// recipe someone cooked never leaks through their profile.
const visibleTo = buildVisibilityClause({ viewerParam: '$1' });
const VISIBLE_COOKS = `
  FROM cook_logs l
  JOIN recipes r ON r.recipe_id = l.recipe_id
  LEFT JOIN users u ON u.user_id = r.user_id
  WHERE l.user_id = $2 AND ${visibleTo}`;

async function loadCookLevels(db, ownerId, viewerId, recentLimit = 8) {
  const [cooks, recent] = await Promise.all([
    db.any(`SELECT r.recipe_id,
        CASE WHEN r.user_id = $2 THEN 'own'
             WHEN r.user_id IS NULL THEN COALESCE(r.skill_level, 'unrated')
             ELSE COALESCE(r.voted_level, 'unrated') END AS level,
        TO_CHAR(MIN(l.cooked_on), 'YYYY-MM-DD') AS first_day
      ${VISIBLE_COOKS}
      GROUP BY r.recipe_id`, [viewerId, ownerId]),
    db.any(`SELECT r.recipe_id, r.title, COALESCE(r.voted_level, r.skill_level) AS skill_level,
        COUNT(*)::int AS times, MAX(l.cooked_on) AS last_cooked
      ${VISIBLE_COOKS}
      GROUP BY r.recipe_id, r.title, r.voted_level, r.skill_level
      ORDER BY last_cooked DESC, r.recipe_id DESC
      LIMIT ${Number(recentLimit)}`, [viewerId, ownerId]),
  ]);

  const { counted, own, overLimit } = pointsFromCooks(cooks.map(row => ({ level: row.level, firstDay: row.first_day })));
  const labelFor = value => SKILL_LEVELS.find(level => level.value === value)?.label || null;
  return {
    ...kitchenRank(counted),
    totalMade: cooks.length,
    // What earned points, by level. No "out of" numbers.
    breakdown: SKILL_LEVELS.map(({ value, label }) => ({
      level: value, label, made: counted[value], points: counted[value] * POINTS[value],
    })),
    unverified: counted.unrated ? { made: counted.unrated, points: counted.unrated * POINTS.unrated } : null,
    notCounted: own || overLimit ? { own, overLimit } : null,
    recent: recent.map(row => ({
      recipe_id: row.recipe_id,
      title: row.title,
      skill_level: row.skill_level,
      skillLabel: labelFor(row.skill_level),
      times: row.times,
    })),
  };
}

module.exports = { POINTS, RANKS, DAILY_NEW, kitchenRank, pointsFromCooks, loadCookLevels };
