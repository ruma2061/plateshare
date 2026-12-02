// Maps ingredient names detected in a fridge photo to names in our ingredients catalog,
// and builds the `scan` view model the pantry page renders.
//
// Matching is deliberately conservative, because the checked names go straight into the
// existing pantry search (exact, case-insensitive catalog matches):
//   1. exact:  case-insensitive equality              "eggs"                 -> "Eggs"
//   2. plural: singular/plural forms of each word     "tomatoes"             -> "tomato"
//   3. fuzzy:  same words once descriptive words      "sharp cheddar cheese" -> "cheddar cheese"
//              (fresh, sliced, baby, ...) are ignored "lettuce"              -> "head lettuce"
// Words that change what the food is never get dropped, so "peanut butter" does not become
// "butter" and "ham" does not become "hamburger". All candidates come from one query.

const CONFIDENCE_RANK = { high: 2, medium: 1, low: 0 };
const MAX_DETECTED = 20;
const MAX_TIPS = 2;
const MAX_NAME_LENGTH = 100;
const MAX_CHOICES = 6;
const CLARIFIABLE_FOODS = new Set(['juice', 'soup', 'sauce', 'cheese', 'bean']);

const SCAN_MESSAGES = Object.freeze({
  aiUnavailable: 'The scanner is busy right now. Add ingredients by hand or try again in a minute.',
  badPhoto: "Couldn't read that photo. Try a clearer picture.",
  noPhoto: 'Choose a photo of your fridge to scan.',
  noMatches: "We didn't spot any ingredients we know. Add them by hand below.",
  cooldown: 'Give the scanner a few seconds before scanning another photo.',
});

// Words that describe the state, size or packaging of a food without changing which food
// it is. Only these may differ between a detected name and its fuzzy catalog match.
const DESCRIPTORS = new Set([
  'fresh', 'freshly', 'raw', 'cooked', 'leftover', 'ripe', 'organic', 'whole', 'plain',
  'baby', 'mini', 'small', 'medium', 'large', 'jumbo', 'extra',
  'sharp', 'mild', 'aged',
  'sliced', 'chopped', 'diced', 'minced', 'shredded', 'grated', 'cubed', 'peeled',
  'frozen', 'canned', 'chilled', 'cold',
  'red', 'yellow', 'purple',
  'head', 'heads', 'bunch', 'bunches', 'block', 'blocks', 'carton', 'cartons', 'bag', 'bags',
  'bottle', 'bottles', 'jar', 'jars', 'can', 'cans', 'pack', 'packs', 'package', 'packages',
  'container', 'containers', 'tub', 'tubs',
  'of', 'and', 'with', 'a', 'an', 'the', 'some',
]);

// Lowercase words with accents folded, so "jalapeños" compares equal to "jalapenos".
const words = name => name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  .split(/[^\p{L}\p{N}]+/u).filter(Boolean);

// One canonical singular form per word, used to compare names.
function singular(word) {
  if (word.length <= 3) return word;
  if (word.length > 4 && word.endsWith('ies')) return `${word.slice(0, -3)}y`; // berries, not pies
  if (/(?:ss|ch|sh|x|z|o)es$/.test(word)) return word.slice(0, -2); // peaches, tomatoes
  if (word.endsWith('s') && !/(?:ss|us|is)$/.test(word)) return word.slice(0, -1); // eggs, not hummus
  return word;
}

// Every spelling of a word worth searching for, so one ILIKE pattern set finds
// "berry" and "berries", "leaf" and "leaves", "tomato" and "tomatoes".
function spellings(word) {
  const forms = new Set([word, singular(word)]);
  if (word.endsWith('ves')) forms.add(`${word.slice(0, -3)}f`);
  for (const base of [...forms]) {
    if (/[^aeiou]y$/.test(base)) forms.add(`${base.slice(0, -1)}ies`);
    if (/(?:s|x|z|ch|sh|o)$/.test(base)) forms.add(`${base}es`);
    forms.add(`${base}s`);
  }
  return [...forms];
}

function describe(name) {
  const tokens = words(name).map(singular);
  const core = [...new Set(tokens.filter(token => !DESCRIPTORS.has(token)))].sort();
  return { lower: name.trim().toLowerCase(), phrase: tokens.join(' '), core: core.join(' ') };
}

const escapeLike = value => value.replace(/[\\%_]/g, char => `\\${char}`);

// Most-used ingredient first, so a fuzzy match lands on the name recipes actually use.
const byUsage = (a, b) => b.uses - a.uses || a.name.length - b.name.length || a.name.localeCompare(b.name);

function pickMatch(detected, candidates) {
  const target = describe(detected);
  if (!target.lower) return null;
  const exact = candidates.filter(c => c.info.lower === target.lower).sort(byUsage);
  if (exact.length) return exact[0];
  const plural = candidates.filter(c => c.info.phrase === target.phrase).sort(byUsage);
  if (plural.length) return plural[0];
  if (!target.core) return null;
  const fuzzy = candidates.filter(c => c.info.core === target.core).sort(byUsage);
  return fuzzy[0] || null;
}

function clarificationChoices(detected, candidates) {
  const { core } = describe(detected);
  if (!CLARIFIABLE_FOODS.has(core)) return [];

  const options = candidates.filter(({ name, uses, info }) =>
    uses > 0 && !/\p{N}/u.test(name) && info.core !== core && info.phrase.endsWith(` ${core}`));
  const choices = new Map();
  for (const option of options.sort(byUsage)) {
    if (!choices.has(option.info.core)) choices.set(option.info.core, option.name);
    if (choices.size === MAX_CHOICES) break;
  }
  return choices.size >= 2 ? [...choices.values()] : [];
}

/**
 * Looks up catalog names for detected ingredient names with a single query.
 * Ambiguous unmatched names may include a `choices` array of catalog names.
 */
async function matchIngredientNames(db, detectedNames) {
  const names = detectedNames.map(name => (typeof name === 'string' ? name.trim().toLowerCase() : ''));
  const patterns = new Set();
  for (const name of names) {
    // Search both the folded and the original spelling ("jalapeno" and "jalapeño").
    const searchWords = new Set([...words(name), ...name.split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean)]);
    for (const word of searchWords) {
      if (word.length < 2 || DESCRIPTORS.has(word) || DESCRIPTORS.has(singular(word))) continue;
      for (const form of spellings(word)) patterns.add(`%${escapeLike(form)}%`);
    }
  }
  if (!patterns.size) return names.map(detected => ({ detected, catalogName: null }));

  // Commas are excluded because the pantry search splits its input on them.
  const rows = await db.any(`
    SELECT BTRIM(i.name) AS name, COUNT(ri.recipe_id)::int AS uses
    FROM ingredients i
    LEFT JOIN recipe_ingredients ri ON ri.ingredient_id = i.ingredient_id
    WHERE i.name ILIKE ANY($1::text[])
      AND POSITION(',' IN i.name) = 0
      AND LENGTH(BTRIM(i.name)) BETWEEN 1 AND $2
    GROUP BY i.ingredient_id, i.name`,
  [[...patterns], MAX_NAME_LENGTH]);
  const candidates = rows.map(row => ({ ...row, info: describe(row.name) }));

  return names.map(detected => {
    const catalogName = pickMatch(detected, candidates)?.name ?? null;
    const choices = catalogName ? [] : clarificationChoices(detected, candidates);
    return { detected, catalogName, ...(choices.length ? { choices } : {}) };
  });
}

const scanError = (message, { ingredients = [], tips = [] } = {}) => ({ status: 'error', message, ingredients, tips });

function normalizeDetection(detection) {
  const ingredients = Array.isArray(detection?.ingredients) ? detection.ingredients : [];
  const tips = Array.isArray(detection?.tips) ? detection.tips : [];
  return {
    ingredients: ingredients
      .filter(item => typeof item?.name === 'string' && item.name.trim())
      .slice(0, MAX_DETECTED)
      .map(item => ({
        name: item.name.trim().toLowerCase(),
        confidence: Object.hasOwn(CONFIDENCE_RANK, item.confidence) ? item.confidence : 'low',
      })),
    tips: tips.filter(tip => typeof tip === 'string' && tip.trim()).slice(0, MAX_TIPS).map(tip => tip.trim()),
  };
}

/**
 * Builds the pantry page's `scan` view model from a detection result and its matches.
 * Matched items come first, most confident first; the first `maxChecked` are pre-checked.
 * If two detections map to the same catalog name, only the more confident one is kept.
 */
function buildScanViewModel(detection, matches, { maxChecked = 8 } = {}) {
  const { ingredients, tips } = normalizeDetection(detection);
  const catalogByName = new Map(matches.map(match => [match.detected, match]));
  const rows = ingredients
    .map((item, order) => {
      const match = catalogByName.get(item.name);
      return { item, order, catalogName: match?.catalogName ?? null, choices: match?.choices };
    })
    .sort((a, b) => Number(Boolean(b.catalogName)) - Number(Boolean(a.catalogName))
      || Number(Boolean(b.choices?.length)) - Number(Boolean(a.choices?.length))
      || CONFIDENCE_RANK[b.item.confidence] - CONFIDENCE_RANK[a.item.confidence]
      || a.order - b.order);

  const seen = new Set();
  let checkedCount = 0;
  const viewIngredients = [];
  for (const { item, catalogName, choices } of rows) {
    const matched = Boolean(catalogName);
    if (matched) {
      const key = catalogName.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
    }
    const checked = matched && checkedCount < maxChecked;
    if (checked) checkedCount += 1;
    viewIngredients.push({
      detected: item.name, catalogName, matched, checked, confidence: item.confidence,
      ...(choices?.length ? { choices } : {}),
    });
  }

  if (!seen.size && !viewIngredients.some(item => item.choices?.length)) {
    return scanError(SCAN_MESSAGES.noMatches, { ingredients: viewIngredients, tips });
  }
  return { status: 'ok', message: null, ingredients: viewIngredients, tips };
}

module.exports = { matchIngredientNames, buildScanViewModel, scanError, SCAN_MESSAGES, singular, spellings };
