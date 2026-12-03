// Skill level tags and kitchen tools: shared helpers, the list filters, and the "My kitchen" page.
const SKILL_LEVELS = [
  { value: 'beginner', label: 'Beginner' },
  { value: 'intermediate', label: 'Intermediate' },
  { value: 'advanced', label: 'Advanced' },
];
const SKILL_VALUES = new Set(SKILL_LEVELS.map(level => level.value));

const skillLabel = value => SKILL_LEVELS.find(level => level.value === value)?.label || null;

// Returns '' for "not set", the level for a valid choice, or null when the value is not allowed.
function readSkillLevel(raw) {
  if (raw === undefined || raw === '') return '';
  return typeof raw === 'string' && SKILL_VALUES.has(raw) ? raw : null;
}

function readToolIds(raw, tools) {
  const values = raw === undefined ? [] : (Array.isArray(raw) ? raw : [raw]);
  if (values.some(value => typeof value !== 'string')) return null;
  const known = new Set(tools.map(tool => String(tool.tool_id)));
  if (values.some(value => !known.has(value))) return null;
  return [...new Set(values)].map(Number);
}

const loadTools = db => db.any('SELECT tool_id, slug, name FROM kitchen_tools ORDER BY sort_order, name');

const recipeTools = (db, recipeId) => db.any(`SELECT t.tool_id, t.slug, t.name
  FROM recipe_tools rt JOIN kitchen_tools t ON t.tool_id = rt.tool_id
  WHERE rt.recipe_id = $1 ORDER BY t.sort_order, t.name`, [recipeId]);

async function saveRecipeTools(t, recipeId, toolIds) {
  await t.none('DELETE FROM recipe_tools WHERE recipe_id = $1', [recipeId]);
  for (const toolId of toolIds) {
    await t.none('INSERT INTO recipe_tools (recipe_id, tool_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [recipeId, toolId]);
  }
}

// Filters for recipe lists. Both use only allowlisted values and the viewer as $1, so they need no new params.
function listFilters(query) {
  const level = typeof query.level === 'string' && SKILL_VALUES.has(query.level) ? query.level : '';
  const myTools = query.tools === 'mine';
  const conditions = [];
  if (level) conditions.push(`COALESCE(r.voted_level, r.skill_level) = '${level}'`);
  if (myTools) {
    conditions.push(`NOT EXISTS (SELECT 1 FROM recipe_tools need
      WHERE need.recipe_id = r.recipe_id
        AND need.tool_id NOT IN (SELECT have.tool_id FROM user_tools have WHERE have.user_id = $1))`);
  }
  return {
    level,
    myTools,
    condition: conditions.length ? conditions.join(' AND ') : 'TRUE',
    params: { ...(level ? { level } : {}), ...(myTools ? { tools: 'mine' } : {}) },
    levelOptions: SKILL_LEVELS.map(option => ({ ...option, selected: option.value === level })),
  };
}

function registerKitchenRoutes(router, { db, verifyCsrf, asyncRoute }) {
  async function renderKitchen(req, res, extra = {}) {
    const userId = req.session.user.user_id;
    const [tools, owned] = await Promise.all([
      loadTools(db),
      db.any('SELECT tool_id FROM user_tools WHERE user_id = $1', [userId]),
    ]);
    const ownedIds = new Set(owned.map(row => row.tool_id));
    return res.render('pages/kitchen', {
      title: 'My kitchen',
      tools: tools.map(tool => ({ ...tool, owned: ownedIds.has(tool.tool_id) })),
      saved: req.query.saved === '1',
      ...extra,
    });
  }

  router.get('/recipes/kitchen', asyncRoute(renderKitchen));
  router.post('/recipes/kitchen', verifyCsrf, asyncRoute(async (req, res) => {
    const tools = await loadTools(db);
    const toolIds = readToolIds(req.body?.tools, tools);
    if (!toolIds) {
      res.status(400);
      return renderKitchen(req, res, { error: 'Choose tools from the list.' });
    }
    const userId = req.session.user.user_id;
    await db.tx(async t => {
      await t.none('DELETE FROM user_tools WHERE user_id = $1', [userId]);
      for (const toolId of toolIds) {
        await t.none('INSERT INTO user_tools (user_id, tool_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [userId, toolId]);
      }
    });
    return res.redirect(303, '/recipes/kitchen?saved=1');
  }));
}

module.exports = {
  SKILL_LEVELS, skillLabel, readSkillLevel, readToolIds, loadTools, recipeTools,
  saveRecipeTools, listFilters, registerKitchenRoutes,
};
