const fs = require('node:fs');
const path = require('node:path');
const { nutritionForDisplay } = require('./nutrition');
const { photoKey } = require('./photoMatching');

// Dish photos matched by title (scripts/fetch-recipe-photos.js). Reread when the file changes,
// so photos appear while the matching script is still running.
const matchedPhotosFile = path.join(__dirname, '../resources/data/recipe-photos.json');
let matchedPhotos = {};
let matchedPhotosStamp = null;
function matchedPhotoFor(title) {
  try {
    const stamp = fs.statSync(matchedPhotosFile).mtimeMs;
    if (stamp !== matchedPhotosStamp) {
      matchedPhotos = JSON.parse(fs.readFileSync(matchedPhotosFile, 'utf8'));
      matchedPhotosStamp = stamp;
    }
  } catch { matchedPhotos = {}; matchedPhotosStamp = null; }
  const match = matchedPhotos[photoKey(title)];
  if (!match || match.none) return null;
  const safe = (value, hosts) => {
    try { const url = new URL(value); return url.protocol === 'https:' && hosts.includes(url.hostname) ? url.href : null; } catch { return null; }
  };
  const src = safe(match.src, ['images.unsplash.com']);
  if (!src) return null;
  return {
    src,
    alt: match.alt || null,
    source: 'Unsplash',
    photographer: String(match.credit_name || 'an Unsplash photographer'),
    photographerUrl: safe(match.credit_url, ['unsplash.com']),
    sourceUrl: safe(match.page_url, ['unsplash.com']),
  };
}

// Bundled category photographs, used when a recipe has neither its own photo nor an Unsplash match.
const categoryPhotos = {
  'Seafood': 'seafood', 'From the kitchen': 'chicken', 'Hearty favorites': 'beef',
  'Cookies & treats': 'cookies', 'Something sweet': 'cake', 'Pizza': 'pizza',
  'Pasta & noodles': 'pasta', 'Soups & stews': 'soup', 'Breakfast': 'breakfast',
  'Fresh salads': 'salad', 'Breads & baking': 'bread', 'Drinks & smoothies': 'drinks',
  'Rice & grains': 'rice', 'Vegetables & sides': 'vegetables', 'From the community': 'kitchen',
};

const recipeCategories = [
  ['Seafood', /\b(crab|salmon|fish|tuna|shrimp|seafood) cakes?\b/i],
  ['From the kitchen', /\b(chicken|turkey)(?: pot)? pies?\b/i],
  ['Hearty favorites', /\b(?:shepherd|cottage)(?:['’]s)? pie\b|\b(meat|steak|beef|pork) pies?\b/i],
  ['Cookies & treats', /\b(cookie|cookies|brownie|brownies|biscotti|fudge|candy|candies|truffle|truffles)\b/i],
  ['Something sweet', /\b(cake|cakes|cupcake|cupcakes|pie|pies|tart|tarts|cobbler|cheesecake|pudding|dessert|ice cream|mousse)\b/i],
  ['Pizza', /\b(pizza|pizzas|flatbread)\b/i],
  ['Pasta & noodles', /\b(pasta|fusilli|spaghetti|linguine|fettuccine|fettucine|farfalle|macaroni|penne|orzo|ravioli|lasagna|lasagne|tortellini|gnocchi|noodle|noodles|ramen)\b/i],
  ['Soups & stews', /\b(soup|soups|stew|stews|chowder|bisque|gumbo|broth)\b|\bchili(?: con carne)?\s*$/i],
  ['Breakfast', /\b(breakfast|brunch|pancake|pancakes|waffle|waffles|omelet|omelette|scrambled|french toast|frittata|quiche|eggs)\b/i],
  ['Fresh salads', /\b(salad|salads|slaw|coleslaw)\b/i],
  ['Breads & baking', /\b(bread|breads|roll|rolls|biscuit|biscuits|muffin|muffins|scone|scones|bagel|bagels|pretzel|pretzels|cornbread)\b/i],
  ['Drinks & smoothies', /\b(smoothie|smoothies|cocktail|cocktails|lemonade|margarita|mojito|sangria|latte|punch|milkshake|drink|drinks|juice)\b/i],
  ['Rice & grains', /\b(rice|risotto|paella|pilaf|quinoa|couscous|biryani|jambalaya)\b/i],
  ['Seafood', /\b(fish|salmon|trout|tuna|cod|haddock|halibut|tilapia|shrimp|prawn|prawns|lobster|crab|scallop|scallops|mussel|mussels|clam|clams|seafood|crawfish)\b/i],
  ['From the kitchen', /\b(chicken|turkey|poultry|drumstick|drumsticks|drumettes|wings)\b/i],
  ['Hearty favorites', /\b(beef|steak|steaks|burger|burgers|meatball|meatballs|meatloaf|lamb|pork|ham|bacon|sausage|ribs|brisket|tenderloin)\b/i],
  ['Vegetables & sides', /\b(vegetable|vegetables|potato|potatoes|carrot|carrots|broccoli|cauliflower|spinach|greens|cabbage|squash|zucchini|pepper|peppers|beans|lentil|lentils|tofu)\b/i],
];

function recipeCopyForDisplay(value) {
  if (typeof value !== 'string') return null;
  // Imported source metadata stays in the database, out of the reading experience.
  const copy = value
    .replace(/^\s*(?:source|recipe source|original recipe)\s*:\s*(?:(?:https?:\/\/|www\.)\S+|[\w.-]+\.[a-z]{2,}(?:\/\S*)?)[ \t]*$/gim, '')
    .replace(/\b(?:https?:\/\/[^\s<>"']+|www\.[^\s<>"']+|(?:[a-z0-9-]+\.)+(?:com|org|net|io|co|edu)(?:\/[^\s<>"']*)?)/gi, '')
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return copy || null;
}

function presentRecipe(recipe) {
  let imageUrl = null;
  try {
    const url = new URL(recipe.image_url);
    if (['http:', 'https:'].includes(url.protocol) && !url.username && !url.password) imageUrl = url.href;
  } catch { /* Recipes may have no photo. */ }
  const [categoryName] = recipeCategories.find(([, pattern]) => pattern.test(recipe.title || ''))
    || ['From the community'];
  const fallbackImage = `/resources/images/recipes/${categoryPhotos[categoryName] || 'kitchen'}.jpg`;
  const fallbackImageAlt = `Illustrative food photograph: ${categoryName.toLowerCase()}`;
  // The author's own photo wins; then a photo of the same dish from Unsplash; then the bundled category photo.
  const stockPhoto = imageUrl ? null : matchedPhotoFor(recipe.title);
  const hasTotalTime = recipe.prep_time != null || recipe.cook_time != null;
  const recipeText = recipe.recipe_type === 'official'
    ? recipeCopyForDisplay
    : value => typeof value === 'string' ? value : null;
  return {
    ...recipe,
    description: recipeText(recipe.description),
    directions: recipeText(recipe.directions),
    image_url: imageUrl, categoryName, fallbackImage, fallbackImageAlt, stockPhoto,
    imageIsIllustrative: !imageUrl,
    displayImage: imageUrl || stockPhoto?.src || fallbackImage,
    displayAlt: imageUrl ? recipe.title : stockPhoto ? (stockPhoto.alt || `A dish like ${recipe.title}`) : fallbackImageAlt,
    author: recipe.author || 'PlateShare',
    authorUrl: recipe.author ? `/profile/${encodeURIComponent(recipe.author)}` : null,
    hasTotalTime, totalMinutes: hasTotalTime ? Number(recipe.prep_time || 0) + Number(recipe.cook_time || 0) : null,
    ...nutritionForDisplay(recipe),
  };
}

module.exports = { presentRecipe, recipeCopyForDisplay };
