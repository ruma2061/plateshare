const { nutritionForDisplay } = require('./nutrition');
const { externalRecipeImageUrl, recipeImageUrl } = require('./photo');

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

const categoryPhotos = {
  Seafood: 'seafood',
  'From the kitchen': 'chicken',
  'Hearty favorites': 'beef',
  'Cookies & treats': 'cookies',
  'Something sweet': 'cake',
  Pizza: 'pizza',
  'Pasta & noodles': 'pasta',
  'Soups & stews': 'soup',
  Breakfast: 'breakfast',
  'Fresh salads': 'salad',
  'Breads & baking': 'bread',
  'Drinks & smoothies': 'drinks',
  'Rice & grains': 'rice',
  'Vegetables & sides': 'vegetables',
  'From the community': 'kitchen',
};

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
  const ownImageUrl = recipeImageUrl(recipe);
  const [categoryName] = recipeCategories.find(([, pattern]) => pattern.test(recipe.title || ''))
    || ['From the community'];
  const illustrativePhoto = !ownImageUrl;
  const imageUrl = ownImageUrl || `/resources/images/recipes/${categoryPhotos[categoryName]}.jpg`;
  const hasTotalTime = recipe.prep_time != null || recipe.cook_time != null;
  const recipeText = recipe.recipe_type === 'official'
    ? recipeCopyForDisplay
    : value => typeof value === 'string' ? value : null;
  return {
    ...recipe,
    description: recipeText(recipe.description),
    directions: recipeText(recipe.directions),
    image_url: imageUrl, categoryName, illustrativePhoto,
    photoSource: ownImageUrl && recipe.recipe_type === 'official' ? externalRecipeImageUrl(recipe.image_source_url) : null,
    author: recipe.author || 'PlateShare',
    authorUrl: recipe.author ? `/profile/${encodeURIComponent(recipe.author)}` : null,
    hasTotalTime, totalMinutes: hasTotalTime ? Number(recipe.prep_time || 0) + Number(recipe.cook_time || 0) : null,
    ...nutritionForDisplay(recipe),
  };
}

module.exports = { presentRecipe, recipeCopyForDisplay };
