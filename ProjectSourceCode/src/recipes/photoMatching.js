// Turns recipe titles into lookup keys and photo search terms.
// "Madwizard's Pumpkin Cookies" -> searches "pumpkin cookies".

const FILLER = new Set([
  'recipe', 'recipes', 'easy', 'easiest', 'quick', 'simple', 'best', 'ever', 'the', 'a', 'an', 'my', 'our',
  'homemade', 'home', 'made', 'ultimate', 'perfect', 'famous', 'classic', 'favorite', 'favourite', 'yummy',
  'delicious', 'amazing', 'awesome', 'wonderful', 'great', 'good', 'super', 'really', 'very', 'special',
  'old', 'fashioned', 'style', 'authentic', 'traditional', 'basic', 'low', 'fat', 'free', 'healthy', 'healthier',
  'copycat', 'version', 'minute', 'minutes', 'hour', 'ingredient', 'ingredients', 'crock', 'pot', 'crockpot',
  'slow', 'cooker', 'microwave', 'oamc', 'ww', 'points', 'diabetic', 'kid', 'kids', 'friendly', 'lighter', 'light',
  'mom', 'moms', 'grandma', 'grandmas', 'granny', 'nana', 'aunt', 'aunts', 'uncle', 'dad', 'dads', 'mother', 'mothers',
  'with', 'and', 'or', 'in', 'on', 'of', 'for', 'to', 'from', 'my', 'i',
]);

function photoKey(title) {
  return String(title || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function words(title) {
  return String(title || '')
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/\b[\w-]+['’]s\b/g, ' ')            // names: "madwizard's", "grandma's"
    .replace(/&/g, ' and ')
    .replace(/[^a-z\s-]/g, ' ')
    .replace(/-/g, ' ')
    .split(/\s+/)
    .filter(word => word.length > 1);
}

function cleaned(text) {
  const all = words(text);
  const kept = all.filter(word => !FILLER.has(word));
  return kept.length ? kept : all;
}

// Full cleaned title first. If that finds nothing, fall back to the part before
// "with", "&" or a comma, which usually names the dish ("Apple Pie & Crust" -> "apple pie").
function searchQueries(title) {
  // " - Duke Diet Fitness Center" and similar tails name a source, not the dish.
  title = String(title || '').split(/\s[-–—:]\s/)[0];
  const full = cleaned(title);
  const head = cleaned(String(title || '').split(/\bwith\b|&|,|\bserved\b|\btopped\b/i)[0]);
  const queries = [full.slice(0, 6).join(' '), head.slice(-3).join(' '), head.slice(-2).join(' '), full.slice(-2).join(' ')];
  return [...new Set(queries.filter(Boolean))];
}

const stem = word => word.replace(/(ies)$/, 'y').replace(/(es|s)$/, '');

// How well a photo's own description fits the recipe. The dish word (the last
// word before "with"/"&", e.g. "pie", "trout", "paella") counts double.
// 0 means the photo never mentions the dish, so it is not used.
function photoScore(title, photoText) {
  const base = String(title || '').split(/\s[-–—:]\s/)[0];
  const head = cleaned(base.split(/\bwith\b|&|,|\bserved\b|\btopped\b/i)[0]);
  const wanted = new Set(cleaned(base).map(stem));
  const dish = head.length ? stem(head[head.length - 1]) : null;
  const text = new Set(words(photoText).map(stem));
  let score = 0;
  for (const word of wanted) if (text.has(word)) score += word === dish ? 2 : 1;
  return score;
}

module.exports = { photoKey, searchQueries, photoScore };
