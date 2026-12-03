// Import a recipe from a YouTube video (Shorts or regular). Gemini watches the video and we fill
// in the normal "Post a recipe" form. Nothing is saved until the cook reviews it and presses Post.
// Only YouTube works: Google lets Gemini open YouTube links directly, while TikTok and Instagram
// don't let other apps read their videos.
const { loadTools } = require('./kitchen');

const MAX_INGREDIENTS = 40;
const COOLDOWN_MS = 5000;
const ONLY_YOUTUBE = 'Only YouTube links work right now. Paste a YouTube Shorts or video link.';

// ---------- Cleaning text ----------

const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…',
  rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', deg: '°', frac12: '½', frac14: '¼', frac34: '¾', times: '×',
  eacute: 'é', egrave: 'è', ntilde: 'ñ', uuml: 'ü', ouml: 'ö', auml: 'ä', ccedil: 'ç', reg: '®', trade: '™', copy: '©',
};

function decodeEntities(value) {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (match, code) => {
    if (code[0] === '#') {
      const point = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(point) && point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : match;
    }
    return NAMED_ENTITIES[code.toLowerCase()] ?? match;
  });
}

// Plain text from a JSON-LD value: no tags, entities decoded, whitespace tidied, no NULs.
function cleanText(value, { keepLines = false } = {}) {
  if (typeof value !== 'string') return '';
  let text = value.replace(/<br\s*\/?>/gi, '\n').replace(/<\/p>/gi, '\n').replace(/<[^>]*>/g, ' ');
  text = decodeEntities(decodeEntities(text)).replace(/\0/g, '');
  text = keepLines
    ? text.split('\n').map(line => line.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n')
    : text.replace(/\s+/g, ' ').trim();
  return text;
}

const truncate = (value, limit) => ([...value].length > limit ? [...value].slice(0, limit).join('').trimEnd() : value);

// ---------- YouTube links ----------

// The video's 11-character id, from youtube.com/shorts/ID, /watch?v=ID, /embed/ID, /live/ID, or
// youtu.be/ID. Anything else, including TikTok, Reels, and recipe websites, gives null.
function youtubeVideo(raw) {
  const withScheme = raw && !/^[a-z][a-z0-9+.-]*:/i.test(raw) ? `https://${raw}` : raw;
  let parsed;
  try { parsed = new URL(withScheme); } catch { return null; }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  const host = parsed.hostname.toLowerCase().replace(/^(www|m)\./, '');
  const valid = value => (/^[A-Za-z0-9_-]{11}$/.test(value || '') ? value : null);
  let id = null;
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    id = valid(parsed.searchParams.get('v')) || valid(parsed.pathname.match(/^\/(?:shorts|embed|live)\/([^/?#]+)/)?.[1]);
  } else if (host === 'youtu.be') {
    id = valid(parsed.pathname.slice(1).split('/')[0]);
  }
  return id ? { id, videoUrl: `https://www.youtube.com/watch?v=${id}` } : null;
}

// ---------- Ingredient lines → quantity / unit / name / notes ----------

const UNICODE_FRACTIONS = {
  '½': '1/2', '⅓': '1/3', '⅔': '2/3', '¼': '1/4', '¾': '3/4', '⅕': '1/5', '⅖': '2/5',
  '⅗': '3/5', '⅘': '4/5', '⅙': '1/6', '⅚': '5/6', '⅛': '1/8', '⅜': '3/8', '⅝': '5/8', '⅞': '7/8',
};
const UNITS = [
  'tablespoons?', 'tbsps?', 'tbs', 'teaspoons?', 'tsps?', 'cups?', 'c', 'ounces?', 'oz', 'fluid ounces?', 'fl\\.? ?oz',
  'pounds?', 'lbs?', 'grams?', 'g', 'kilograms?', 'kg', 'milliliters?', 'millilitres?', 'ml', 'liters?', 'litres?', 'l',
  'pinch(?:es)?', 'dash(?:es)?', 'cloves?', 'cans?', 'jars?', 'packages?', 'pkgs?', 'sticks?', 'slices?', 'quarts?', 'qts?',
  'pints?', 'pts?', 'gallons?', 'bunch(?:es)?', 'sprigs?', 'handfuls?', 'pieces?', 'heads?', 'stalks?', 'bottles?', 'bags?',
];
const UNIT_PATTERN = new RegExp(`^(${UNITS.join('|')})\\.?(?=\\s|$)\\s*`, 'i');
const QUANTITY_PATTERN = /^(\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?)(?:\s*(?:-|–|to)\s*(?:\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?))?\s*/;

function toNumber(text) {
  const parts = text.trim().split(/\s+/);
  let total = 0;
  for (const part of parts) {
    if (part.includes('/')) {
      const [top, bottom] = part.split('/').map(Number);
      if (!bottom) return null;
      total += top / bottom;
    } else {
      total += Number(part);
    }
  }
  return Number.isFinite(total) ? total : null;
}

function parseIngredientLine(line) {
  let text = cleanText(line)
    .replace(/(\d)\s*([½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞])/g, (match, digit, fraction) => `${digit} ${UNICODE_FRACTIONS[fraction]}`)
    .replace(/[½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]/g, fraction => UNICODE_FRACTIONS[fraction])
    .replace(/^[-•*▢□]\s*/, '');
  if (!text) return null;
  let quantity = '';
  let unit = '';
  const amount = QUANTITY_PATTERN.exec(text);
  if (amount) {
    const number = toNumber(amount[1]);
    if (number !== null && number <= 99999999.99) {
      quantity = String(Math.round(number * 100) / 100);
      text = text.slice(amount[0].length);
      const unitMatch = UNIT_PATTERN.exec(text);
      if (unitMatch) {
        unit = unitMatch[1].toLowerCase();
        text = text.slice(unitMatch[0].length);
      }
      text = text.replace(/^of\s+/i, '');
    }
  }
  const comma = text.indexOf(',');
  let name = (comma > 0 ? text.slice(0, comma) : text).trim();
  let notes = (comma > 0 ? text.slice(comma + 1) : '').trim();
  if (!name) return null;
  if ([...name].length > 100) {
    notes = [[...name].slice(100).join(''), notes].filter(Boolean).join(' ');
    name = truncate(name, 100);
  }
  return { name, quantity, unit: truncate(unit, 30), notes: truncate(notes, 500) };
}

function ingredientRows(list) {
  const rows = [];
  const byName = new Map();
  for (const line of (Array.isArray(list) ? list : [list]).filter(item => typeof item === 'string')) {
    const row = parseIngredientLine(line);
    if (!row) continue;
    const key = row.name.toLowerCase();
    if (byName.has(key)) {
      // The form doesn't allow the same ingredient twice, so fold repeats into the first row's notes.
      const first = byName.get(key);
      first.notes = truncate([first.notes, `also ${cleanText(line)}`].filter(Boolean).join('; '), 500);
      continue;
    }
    if (rows.length >= MAX_INGREDIENTS) break;
    byName.set(key, row);
    rows.push(row);
  }
  return rows;
}

// ---------- Guesses the cook can change before posting ----------

const TOOL_HINTS = {
  oven: /\b(bake|baking|oven|roast|broil|preheat)/i,
  microwave: /\bmicrowave/i,
  blender: /\bblender|blend until (smooth|pureed|puréed)/i,
  'food-processor': /food processor/i,
  'stand-mixer': /(stand|electric|hand) mixer/i,
  'slow-cooker': /slow cooker|crock ?pot/i,
  'pressure-cooker': /pressure cooker|instant pot/i,
  'air-fryer': /air fryer/i,
  grill: /\bgrill(ing|ed)?\b(?! pan)/i,
  'deep-fryer': /deep[- ]fr(y|yer)/i,
};

function guessSkillLevel(totalMinutes, ingredientCount) {
  if (totalMinutes > 90 || ingredientCount > 14) return 'advanced';
  if (totalMinutes <= 30 && ingredientCount <= 8) return 'beginner';
  return 'intermediate';
}

function formFromVideoRecipe(recipe, { sourceUrl = '', imageUrl = '' } = {}) {
  const rows = ingredientRows(recipe.ingredients);
  const directions = truncate(recipe.steps.map((step, i) => `${i + 1}. ${step}`).join('\n'), 10000);
  const prep = recipe.prep_minutes;
  const cook = recipe.cook_minutes;
  return {
    title: truncate(recipe.title, 150),
    description: truncate(recipe.description, 2000),
    cuisine: truncate(recipe.cuisine, 100),
    directions,
    prep_time: prep === null ? '' : String(prep),
    cook_time: cook === null ? '' : String(cook),
    servings: recipe.servings === null ? '' : String(recipe.servings),
    image_url: imageUrl,
    ingredientRows: rows,
    ingredients: '',
    skill_level: guessSkillLevel((prep || 0) + (cook || 0), rows.length),
    toolSlugs: Object.entries(TOOL_HINTS).filter(([, pattern]) => pattern.test(directions)).map(([slug]) => slug),
    source_url: sourceUrl,
  };
}

// ---------- Routes ----------

function registerImportRoutes(router, { db, verifyCsrf, asyncRoute, readVideo }) {
  // Lazy-required so compose.js and this file can share helpers without a load-order loop.
  const { renderRecipeForm } = require('./compose');
  const { recipeFromVideo } = require('../ai/videoRecipe');
  const readVideoRecipe = readVideo || recipeFromVideo;
  const lastImport = new Map();

  const renderImport = (req, res, extra = {}) => res.render('pages/import-recipe', {
    title: 'Import from YouTube', url: '', ...extra,
  });

  router.get('/recipes/import', (req, res) => renderImport(req, res));

  router.post('/recipes/import', verifyCsrf, asyncRoute(async (req, res) => {
    const raw = typeof req.body?.url === 'string' ? req.body.url.trim().slice(0, 2048) : '';
    const fail = (message, status = 400) => renderImport(req, res.status(status), { error: message, url: raw });
    const video = youtubeVideo(raw);
    if (!video) return fail(raw ? ONLY_YOUTUBE : 'Paste a YouTube Shorts or video link.');

    const userId = req.session.user.user_id;
    const now = Date.now();
    if (now - (lastImport.get(userId) || 0) < COOLDOWN_MS) {
      return fail('One import every few seconds, please. Try again in a moment.', 429);
    }
    lastImport.set(userId, now);
    if (lastImport.size > 5000) lastImport.clear();

    let recipe;
    try {
      recipe = await readVideoRecipe({ videoUrl: video.videoUrl });
    } catch (error) {
      if (error?.reason === 'not_configured') {
        return fail('Video import isn’t set up on this server yet. You can still post the recipe by hand.', 503);
      }
      console.error('Video recipe import failed:', error?.message);
      return fail('We couldn’t read that video just now. Try again in a minute.', 502);
    }
    if (!recipe.found) {
      return fail('We couldn’t find a recipe in that video. Try another one, or post the recipe by hand.', 422);
    }

    const tools = await loadTools(db);
    const { toolSlugs, ...form } = formFromVideoRecipe(recipe, {
      sourceUrl: video.videoUrl, imageUrl: `https://i.ytimg.com/vi/${video.id}/hqdefault.jpg`,
    });
    form.tools = tools.filter(tool => toolSlugs.includes(tool.slug)).map(tool => String(tool.tool_id));
    const missing = !form.directions || !form.ingredientRows.length;
    return renderRecipeForm(db, req, res, {
      form,
      importedFrom: 'YouTube',
      error: missing ? 'Part of this recipe didn’t come through. Fill in the missing ingredients or directions before posting.' : undefined,
      field: missing ? (form.ingredientRows.length ? 'directions' : 'ingredient_name[]') : undefined,
    });
  }));
}

module.exports = { registerImportRoutes, youtubeVideo, parseIngredientLine, cleanText, formFromVideoRecipe };
