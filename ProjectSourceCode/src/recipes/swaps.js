// Ingredient swaps: "out of buttermilk? use milk + lemon juice". Swaps hang off an ingredient
// term (like "buttermilk") so one swap helps every recipe that uses that ingredient, whatever
// the exact ingredient name is ("low-fat buttermilk", "Buttermilk").
const { parsePositiveInt32 } = require('../lib/http');

const SWAP_LIMIT = 100;
const NOTE_LIMIT = 200;
const SWAPS_PER_TERM = 8;
const HOURLY_SUGGESTION_LIMIT = 20;

// Names that contain a term but aren't that ingredient. "peanut butter" isn't butter.
const NOT_THE_SAME = [
  'peanut butter', 'almond butter', 'apple butter', 'cashew butter', 'butter beans', 'butter lettuce',
  'milk chocolate', 'egg noodles', 'egg roll', 'egg white', 'egg yolk', 'ice cream',
  'cream of mushroom', 'cream of chicken', 'cream of celery', 'garlic powder', 'garlic salt',
  'onion powder', 'onion salt', 'onion soup', 'onion straws', 'green onion', 'spring onion',
  'rice noodles', 'rice paper', 'rice wine', 'rice flour', 'rice cakes', 'sugar snap', 'ginger ale',
  'almond milk', 'cashew milk', 'soy milk', 'oat milk', 'rice milk', 'condensed milk', 'milk powder',
  'dry milk', 'powdered milk', 'cinnamon sugar', 'crystal sugar', 'coarse sugar',
  'jam sugar', 'bacon bits', 'bacon drippings', 'bacon grease', 'pomegranate molasses',
  'vanilla yogurt', 'vanilla soy yogurt', 'soy yogurt', 'yogurt sauce', 'honey dijon',
];

// Names that are a product made from the ingredient, not the ingredient: "olive oil spray".
const NOT_AN_INGREDIENT = /(?:^|\s)(?:dressing|vinaigrette|dip|mix|cereal|frosting|spray|substitute|crust|dough|colored|decorating|pickled|teriyaki|flowers)(?:\s|$)/;

// Swaps for these assume the fresh ingredient ("1 tsp dried per 1 tbsp fresh").
const FRESH_ONLY = new Set(['basil', 'oregano', 'thyme', 'rosemary', 'ginger', 'garlic', 'onion']);
const NOT_FRESH = /(?:^|\s)(?:dried|dry|ground|flakes|granules|powder|powdered|candied|crystallized|oil)(?:\s|$)/;

const escapeRegex = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Lowercase, no accents or punctuation, single spaces. Matches the term rule in the database.
function normalizeTerm(value) {
  if (typeof value !== 'string') return '';
  return value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9 &-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60)
    .trim()
    .replace(/^[&-]+\s*/, '');
}

const wordPattern = term => new RegExp(`(?:^|\\s)${escapeRegex(term)}(?:e?s)?(?=\\s|$)`);

// Pick the most specific known term in an ingredient name: "brown sugar" beats "sugar".
function matchTerm(name, terms) {
  const normalized = normalizeTerm(name);
  const known = new Set(terms);
  // Someone already added swaps for exactly this ingredient.
  if (known.has(normalized)) return normalized;
  if (NOT_AN_INGREDIENT.test(normalized)) return null;
  let text = ` ${normalized} `;
  for (const phrase of NOT_THE_SAME) {
    if (!known.has(phrase)) text = text.replace(wordPattern(phrase), ' ');
  }
  const sorted = [...terms].sort((a, b) => b.length - a.length);
  const term = sorted.find(candidate => wordPattern(candidate).test(text)) || null;
  if (term && FRESH_ONLY.has(term) && NOT_FRESH.test(normalized)) return null;
  return term;
}

function parseSwapForm(body = {}) {
  const swap = typeof body.swap === 'string' ? body.swap.trim().replace(/\s+/g, ' ') : '';
  const note = typeof body.note === 'string' ? body.note.trim().replace(/\s+/g, ' ') : '';
  if (!swap || swap.includes('\0')) return { error: 'Write what to use instead.' };
  if ([...swap].length > SWAP_LIMIT) return { error: `Keep the swap under ${SWAP_LIMIT} characters.` };
  if (note.includes('\0') || [...note].length > NOTE_LIMIT) return { error: `Keep the tip under ${NOTE_LIMIT} characters.` };
  return { swap, note: note || null };
}

// Everything the recipe page needs: which ingredients have swaps, and the swaps themselves.
async function loadSwaps(db, viewerId, ingredients) {
  if (!ingredients.length) return { swapGroups: [], swapChoices: [] };
  const terms = (await db.any('SELECT DISTINCT term FROM ingredient_swaps')).map(row => row.term);
  const byIngredient = ingredients.map(item => ({ item, term: matchTerm(item.name, terms) }));
  const wanted = [...new Set(byIngredient.map(entry => entry.term).filter(Boolean))];
  const rows = wanted.length ? await db.any(
    `SELECT s.swap_id, s.term, s.swap, s.note, s.submitted_by, u.username,
        COUNT(v.user_id)::int AS votes,
        COALESCE(BOOL_OR(v.user_id = $1), FALSE) AS voted
      FROM ingredient_swaps s
      LEFT JOIN users u ON u.user_id = s.submitted_by
      LEFT JOIN ingredient_swap_votes v ON v.swap_id = s.swap_id
      WHERE s.term = ANY($2)
      GROUP BY s.swap_id, u.username
      ORDER BY votes DESC, (s.submitted_by IS NULL) DESC, s.swap_id`,
    [viewerId, wanted]) : [];

  const swapsByTerm = new Map();
  for (const row of rows) {
    const list = swapsByTerm.get(row.term) || [];
    if (list.length < SWAPS_PER_TERM) {
      list.push({
        ...row,
        isMine: row.submitted_by === viewerId,
        byLine: row.username ? `@${row.username}` : 'PlateShare',
        votesLabel: row.votes ? `Helpful · ${row.votes}` : 'Helpful',
      });
    }
    swapsByTerm.set(row.term, list);
  }

  const groups = new Map();
  for (const { item, term } of byIngredient) {
    if (!term || !swapsByTerm.has(term)) continue;
    const group = groups.get(term) || { term, names: [], swaps: swapsByTerm.get(term) };
    group.names.push(item.name);
    groups.set(term, group);
  }
  return {
    swapGroups: [...groups.values()].map(group => ({ ...group, label: group.names.join(', ') })),
    swapChoices: ingredients.map(item => ({ ingredient_id: item.ingredient_id, name: item.name })),
    swapIngredientIds: new Set(byIngredient.filter(entry => entry.term && swapsByTerm.has(entry.term))
      .map(entry => entry.item.ingredient_id)),
  };
}

function registerSwapRoutes(router, { db, verifyCsrf, loadRecipe, asyncRoute, renderDetail }) {
  const back = (req, flag) => `/recipes/${req.recipeId}${flag ? `?swap=${flag}` : ''}#swaps`;

  router.post('/recipes/:recipeId/swaps', verifyCsrf, loadRecipe, asyncRoute(async (req, res) => {
    const userId = req.session.user.user_id;
    const fail = (status, swapError) => res.status(status) && renderDetail(req, res, {
      swapError, swapForm: { ingredient_id: Number(req.body.ingredient_id) || null, swap: req.body.swap, note: req.body.note },
    });
    const ingredientId = parsePositiveInt32(req.body.ingredient_id);
    const ingredient = ingredientId && await db.oneOrNone(
      `SELECT i.name FROM recipe_ingredients ri JOIN ingredients i ON i.ingredient_id = ri.ingredient_id
        WHERE ri.recipe_id = $1 AND ri.ingredient_id = $2`, [req.recipeId, ingredientId]);
    if (!ingredient) return fail(400, 'Pick an ingredient from this recipe.');
    const form = parseSwapForm(req.body);
    if (form.error) return fail(400, form.error);

    const recent = await db.one(`SELECT COUNT(*)::int AS n FROM ingredient_swaps
      WHERE submitted_by = $1 AND created_at > NOW() - INTERVAL '1 hour'`, [userId]);
    if (recent.n >= HOURLY_SUGGESTION_LIMIT) return fail(429, 'You’ve suggested a lot of swaps lately. Try again in a bit.');

    const terms = (await db.any('SELECT DISTINCT term FROM ingredient_swaps')).map(row => row.term);
    const term = matchTerm(ingredient.name, terms) || normalizeTerm(ingredient.name);
    if (!term) return fail(400, 'That ingredient can’t take swaps.');
    const inserted = await db.oneOrNone(
      `INSERT INTO ingredient_swaps (term, swap, note, submitted_by) VALUES ($1, $2, $3, $4)
        ON CONFLICT DO NOTHING RETURNING swap_id`, [term, form.swap, form.note, userId]);
    if (!inserted) return fail(400, 'That swap is already listed.');
    return res.redirect(303, back(req, 'added'));
  }));

  // Toggle a "helpful" vote. You can't vote for your own swap.
  router.post('/recipes/:recipeId/swaps/:swapId/helpful', verifyCsrf, loadRecipe, asyncRoute(async (req, res) => {
    const userId = req.session.user.user_id;
    const swapId = parsePositiveInt32(req.params.swapId);
    const swap = swapId && await db.oneOrNone('SELECT submitted_by FROM ingredient_swaps WHERE swap_id = $1', [swapId]);
    if (!swap) return res.redirect(303, back(req));
    if (swap.submitted_by !== userId) {
      const removed = await db.any(
        'DELETE FROM ingredient_swap_votes WHERE swap_id = $1 AND user_id = $2 RETURNING swap_id', [swapId, userId]);
      if (!removed.length) {
        await db.none('INSERT INTO ingredient_swap_votes (swap_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [swapId, userId]);
      }
    }
    return res.redirect(303, back(req));
  }));

  router.post('/recipes/:recipeId/swaps/:swapId/delete', verifyCsrf, loadRecipe, asyncRoute(async (req, res) => {
    const swapId = parsePositiveInt32(req.params.swapId);
    if (swapId) {
      await db.none('DELETE FROM ingredient_swaps WHERE swap_id = $1 AND submitted_by = $2', [swapId, req.session.user.user_id]);
    }
    return res.redirect(303, back(req, 'removed'));
  }));
}

module.exports = { normalizeTerm, matchTerm, parseSwapForm, loadSwaps, registerSwapRoutes, NOT_THE_SAME };
