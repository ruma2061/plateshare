const { nutritionForDisplay } = require('./nutrition');
const { externalRecipeImageUrl, recipeImageUrl } = require('./photo');

// Ordered from specific compound dishes to broader dish types.
// classifyRecipe checks the primary dish head (before "with"/"over"/"served with") first
// so "Pork Tenderloin with Balsamic Sauce" matches pork rather than sauce.
const recipeCategories = [
  // Compound disambiguations
  ['Sauces & dressings', /\b(pasta|spaghetti|pizza|marinara|tomato|barbecue|bbq|teriyaki|peanut|chili|cheese|cranberry|caramel|chocolate|butter|fruit|grilling|dipping|ice\s+cream|truffle)\s+sauces?\b|\bsalad\s+dressings?\b|\byogurt\b.*\bdressings?\b|\bhoney\s+mustard(?:\s+(?:sauce|dressing|dip|glaze))?\s*$|\bglaze\s+for\b|\bgingerbread\s+house\s+glue\b/i],
  ['Coffee & tea', /\b(?:pumpkin\s+pie|apple\s+pie)\s+(?:cappuccinos?|lattes?|coffee|mochas?)\b/i],
  ['Smoothies & drinks', /\b(?:oatmeal|yogurt)\b.*\bsmoothies?\b/i],
  ['Sweet breakfast', /\byogurt\b.*\bmuffins?\b/i],
  ['Dips & starters', /\b(?:burger|cheeseburger|cannoli|nacho|taco|spinach|artichoke|bean|cheese|buffalo)\b.*\bdips?\b|\bpotato\s+crisps?\b|\b(?:egg|spring)\s+rolls?\b/i],
  ['Sandwiches & wraps', /\b(?:egg|chicken|tuna|caprese|club|salad)\b.*\bsandwich(?:es)?\b|\bs\.o\.s\.?(?:\s|$)/i],
  ['Fresh salads', /\bcheeseburger\s+salad\b|\bchicken[- ]fruit\s+salad\b|\bgreens\b.*\b(?:vinaigrette|dressing)\b/i],
  ['Seafood', /\b(crab|salmon|fish|tuna|shrimp|lobster|clam|oyster|cod|seafood)\s+cakes?\b|\bshrimp\s+cocktail\b|\bshrimp\s+(?:and|&)\s+cocktail\s+sauce\b/i],
  ['Vegetables & sides', /\b(bean|potato|corn|rice|veggie|vegetable|tofu|quinoa|lentil|zucchini)\s+cakes?\b|\ba\s+cake\s+of\s+potato\b|\bavocado\s+cocktail\b|\bvegetable\s+steaks?\b|\btofu\s+["']?fish["']?\s+sticks?\b/i],
  ['Poultry', /\bchicken\s+bites?\b|\bsalsa\s+chicken\b/i],
  ['Casseroles & bakes', /\b(chicken|turkey|beef|veggie|vegetable)(?:\s+pot)?\s+pies?\b|\b(?:shepherd|cottage)(?:['’]s)?\s+pie\b|\b(meat|steak|beef|pork|tamale|taco)\s+pies?\b|\bpotato\s+scallops?\b|\bstuffed\s+cabbage\s+rolls?\b|\bkugel\b/i],
  ['Savory breakfast', /\b(quiche|frittata|huevos\s+rancheros|breakfast\s+(?:casserole|bake|burrito|taco|bowl)|egg\s+casserole)\b/i],
  ['Chilled desserts', /\b(bread|rice|corn|tapioca|chia|banana|chocolate|butterscotch|vanilla|sticky\s+toffee)\s+pudding\b|\bfruit\s+salad\b|\bjello\s+(?:salad|mold)\b|\bsnickers\s+salad\b|\bambrosia\b|\bbanana\s+split\b/i],
  ['Breads & baking', /\b(banana|pumpkin|zucchini|corn|garlic|soda|beer|irish|quick|nut|date|cranberry|monkey|ginger)\s+bread\b|\b(tea|pumpkin|french|fruit|cranberry|banana|date)\s+loaf\b|\byorkshire\s+pudding\b|\bdate\s+(?:and|&)\s+nut\b|\bpr[eé]ou\b/i],
  ['Cakes & pastries', /\b(?:fudge|cookie)\s+(?:cakes?|cupcakes?)\b|\bcookie[- ]filled\s+cupcakes?\b|\btruffle\b.*\btortes?\b|\bpumpkin\b.*\broll\b|\bteisen\s+cymraeg\b|\bcigars?\b.*\b(?:almonds?|honey|phyllo|filo)\b/i],
  ['Cookies & treats', /\bchocolate[- ]covered\s+coffee\s+beans?\b|\bpeanut\s+butter\s+(?:balls?|cups?|fudge|bars?|squares?|blossoms?|cookies?|bites?|fingers?|affairs?)\b|\bbrunsli\b|\bmrs\.?\s*fields\b|\bblizzard\s+mix\b/i],
  ['Pizza', /\b(pizzas?|flatbreads?|calzones?|calzoni|stromboli)\b/i],
  ['Soups & stews', /\b(soups?|stews?|chowders?|bisques?|gumbos?|broths?|bouillons?|minestrone|borscht|borshch|gazpacho|potage|ragout|goulash|posole|pozole|pho|sagamite)\b|\bchili(?:\s+con\s+carne)?\s*$/i],
  ['Burgers', /\b(cheeseburgers?|hamburgers?|burgers?|patty\s+melts?|sloppy\s+joes?)\b/i],
  ['Tacos & Mexican', /\b(tacos?|burritos?|quesadillas?|nachos?|enchiladas?|fajitas?|chimichangas?|taquitos?|tostadas?|tamales?|carnitas|empanadas?|chile\s+rellenos?|mexican\s+layer)\b/i],
  ['Fresh salads', /\b(salads?|slaws?|coleslaws?|fattoush|tabbouleh|caprese)\b/i],
  ['Pasta & noodles', /\b(pasta|fusilli|spaghetti|spaghettini|linguine|linguini|fettuccine|fettucine|fettuccini|farfalle|rotelli|rotini|macaroni|mac\s*(?:&|and)\s*cheese|penne|orzo|ravioli|lasagna|lasagne|tortellini|gnocchi|ziti|rigatoni|manicotti|cannelloni|stuffed\s+shells|jumbo\s+shells|carbonara|alfredo|bolognese|stroganoff|noodles?|ramen|udon|soba|pad\s+thai|lo\s+mein|chow\s+mein|vermicelli|spaetzle)\b/i],
  ['Pies & tarts', /\b(pies?|tarts?|tartlets?|galettes?|cobblers?|crumbles?|strudels?|turnovers?)\b|\b(?:apple|peach|berry|pear|fruit|rhubarb|cherry|plum|oat|baked)\s+crisps?\b|\bcrisps?\s*$/i],
  ['Cookies & treats', /\b(cookies?|brownies?|blondies?|biscotti|macaroons?|macarons?|shortbread|fudge|toffee|brittle|pralines?|candies|candy|truffles?|bark|clusters?|chewies?|kisses|marshmallows?|bars?|squares?|bites?|treats?|cut-outs?|snickerdoodles?|gingersnaps?|oatmeal\s+chews?)\b/i],
  ['Cakes & pastries', /\b(cakes?|fruitcakes?|cupcakes?|cheesecakes?|tortes?|shortcakes?|bundt|angel\s+food|coffee\s+cake|doughnuts?|donuts?|croissants?|danish|napoleons?|meringues?|eclairs?|profiteroles?|baba\s+au\s+rhum|baklava|galaktoboureko|katayif|churros?|beignets?|cannoli|galopita)\b/i],
  ['Chilled desserts', /\b(ice\s+cream|sorbets?|sherbets?|sherberts?|gelatos?|popsicles?|parfaits?|puddings?|mousses?|custards?|flans?|trifles?|tiramis[uù]|panna\s+cotta|cr[eè]me\s+br[uû]l[eé]e|souffl[eé]s?|compotes?|jello|gelatin|cranachan|fool|jubilee|desserts?|yogurt|ganache|freeze)\b/i],
  ['Sweet breakfast', /\b(pancakes?|waffles?|french\s+toast|cr[eê]pes?|oatmeal|granola|porridge|muffins?|scones?|cinnamon\s+rolls?|sticky\s+buns?|coffee\s+buns?|blintz(?:es)?)\b/i],
  ['Savory breakfast', /\b(breakfast|brunch|omelets?|omelettes?|scrambles?|scrambled|eggs?|benedict|shakshuka|hash\s*browns?|deviled\s+eggs?)\b/i],
  ['Sandwiches & wraps', /\b(sandwich(?:es)?|wraps?|paninis?|grilled\s+cheese|hoagies?|subs?|heroes|melts?|sliders?|hot\s+dogs?|cheese\s+dogs?|curly\s+dogs?|pitas?|pockets?|jaffles?|reuben|po['’]?\s*boys?|banh\s+mi|toasts?|bruschetta|crostini|welsh\s+rarebit|welch\s+rabbit)\b/i],
  ['Dips & starters', /\b(dips?|hummus|salsas?|guacamole|baba\s+ghanoush|spreads?|fondue|tapenade|canapes?|crackers?|party\s+mix|nibblers?|appetizers?|stuffed\s+mushrooms?|spring\s+rolls?|egg\s+rolls?|puffs?|cheese\s+ring|cream\s+cheese|spicy\s+nuts|cheese\s+balls?|roquefort\s+balls?)\b/i],
  ['Sauces & dressings', /\b(sauces?|dressings?|vinaigrettes?|marinades?|gravies|gravy|chutneys?|relish(?:es)?|chow\s+chow|jams?|jellies|jelly|preserves|marmalades?|apple\s+butter|aioli|mayonnaise|pesto|raita|rubs?|seasonings?|spice\s+mix|togarashi|lebkuchengew[uü]rz|horseradish\s+cream|marinara|topping|glaze|syrup)\b/i],
  ['Cocktails', /\b(cocktails?|martinis?|mochatini|margaritas?|mojitos?|mimosas?|sangrias?|sangrita|absinthe|mezcal|liqueurs?|guinness|old\s+fashioned|fizz|spritz|daiquiris?|negronis?|manhattans?|whiskey|vodka|gin|rum|bourbon|tequila|(?<!non[- ])alcoholic|champagne|wabo[- ]?jito|afterglow|lo\s+scudetto)\b/i],
  ['Coffee & tea', /\b(coffee|espresso|lattes?|cappuccinos?|mochas?|chai|teas?|hot\s+chocolate|hot\s+cocoa|cocoa|eggnog)\b/i],
  ['Smoothies & drinks', /\b(smoothies?|milkshakes?|shakes?|lassis?|lemonades?|limeades?|ciders?|coolers?|sparklers?|sodas?|juices?|mocktails?|elixirs?|punch|drinks?|beverages?)\b/i],
  ['Curries & stir-fries', /\b(curries|curry|stir[- ]?fries|stir[- ]?fry|tikka|masala|vindaloo|korma|teriyaki|szechwan|sichuan|kung\s+pao|bibimbap|bi\s+bim\s+bop|kofta|kibbee|shawarma|falafel|tagine|gyros?|kebabs?|kabobs?|satay|yakitori|adobo|karaage)\b/i],
  ['Rice & grains', /\b(rice|risotto|paella|pilaf|quinoa|couscous|biryani|jambalaya|farro|barley|grits|polenta|congee|limping\s+susan)\b/i],
  ['Casseroles & bakes', /\b(casseroles?|bakes?|gratins?|au\s+gratin|parmigiana|stuffings?|ratatouille|meatloaves|meatloafs?|meat\s+loafs?|rouladen|baked\s+beans?|skillet\s+dinner|shipwreck\s+dinner|toad\s+in\s+the\s+hole|stuffed\s+(?:peppers?|pumpkin|squash))\b/i],
  ['Seafood', /\b(fish|codfish|salmon|trout|tuna|cod|haddock|halibut|tilapia|flounder|snapper|grouper|mahi|sea\s+bass|bass|catfish|sole|swordfish|perch|mackerel|sardines?|anchovies|shrimp|prawns?|(?<!red\s)lobster|crab|crabmeat|scallops?|mussels?|clams?|oysters?|calamari|squid|ceviche|gravlax|caviar|seafood|crawfish)\b/i],
  ['Poultry', /\b(chicken|turkey|duck|cornish\s+hens?|poultry|drumsticks?|drumettes?|wings?|hen)\b/i],
  ['Steaks & roasts', /\b(steaks?|sirloin|filet\s+mignon|fillet\s+mignon|rib\s*eyes?|roasts?|pot\s+roast|lamb|veal|chops?|meatballs?|spiedini|beef|venison|goat|beaver|jerky|foie\s+gras)\b/i],
  ['BBQ & pork', /\b(pork|ham|bacon|sausages?|ribs?|spareribs?|brisket|tenderloin|bratwurst|andouille|pancetta|chorizo|gammon|barbecue|bbq|franks?|chitlins?|chitterlings?)\b/i],
  ['Breads & baking', /\b(breads?|loaves|loaf|rolls?|buns?|biscuits?|bagels?|pretzels?|cornbread|focaccia|brioche|baguettes?|sourdough|naan|dough|yeast|hush\s*puppies?|popovers?|pita)\b/i],
  ['Vegetables & sides', /\b(vegetables?|veggies?|potato(?:es)?|sweet\s+potato(?:es)?|yams?|fries|carrots?|broccoli|cauliflower|spinach|kale|greens|cabbage|squash|pumpkin|zucchini|eggplant|aubergine|asparagus|brussels\s+sprouts?|artichokes?|carciofi|mushrooms?|onions?|corn|peppers?|green\s+chile|okra|celery|radish(?:es)?|parsnips?|beets?|beetroot|turnips?|fennel|beans?|lentils?|chickpeas?|peas?|tofu|edamame|endive|bok\s+choy|nettles?|plantains?)\b/i],
  ['Fresh fruit', /\b(peach(?:es)?|bananas?|pineapples?|strawberries|blueberries|raspberries|blackberries|berries|apples?|pears?|melons?|mango(?:es)?|cherries|cherry|plums?|apricots?|figs?|grapes?|citrus|oranges?|lemons?|limes?|cranberries|rhubarb|fruit)\b/i],
  ['Cookies & treats', /\b(chocolate|caramel|butterscotch|toffee|sugar\s+rounds|crunch|opera\s+creams)\b/i],
];

const cuisineCategories = [
  ['Tacos & Mexican', /\b(mexican|tex-mex|latin)\b/i],
  ['Pasta & noodles', /\b(italian)\b/i],
  ['Curries & stir-fries', /\b(indian|thai|asian|chinese|korean|japanese|middle\s+eastern|moroccan)\b/i],
  ['Fresh salads', /\b(mediterranean|greek)\b/i],
];

const categoryPhotos = {
  Seafood: 'seafood',
  Poultry: 'chicken',
  'BBQ & pork': 'beef',
  'Steaks & roasts': 'steak',
  Burgers: 'burger',
  'Sandwiches & wraps': 'sandwich',
  'Tacos & Mexican': 'tacos',
  'Cookies & treats': 'cookies',
  'Cakes & pastries': 'cake',
  'Pies & tarts': 'pie',
  'Chilled desserts': 'dessert',
  Pizza: 'pizza',
  'Pasta & noodles': 'pasta',
  'Soups & stews': 'soup',
  'Savory breakfast': 'breakfast',
  'Sweet breakfast': 'pancakes',
  'Fresh salads': 'salad',
  'Breads & baking': 'bread',
  Cocktails: 'drinks',
  'Coffee & tea': 'coffee',
  'Smoothies & drinks': 'smoothie',
  'Rice & grains': 'rice',
  'Curries & stir-fries': 'curry',
  'Casseroles & bakes': 'casserole',
  'Dips & starters': 'dip',
  'Sauces & dressings': 'sauce',
  'Vegetables & sides': 'vegetables',
  'Fresh fruit': 'fruit',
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

function classifyRecipe(recipe) {
  const title = (recipe?.title || '').trim();
  if (title) {
    // Check the main dish head before side/sauce modifiers first.
    const primaryHead = title.split(/\s+(?:with|w\/|served\s+with|topped\s+with|over|in(?:\s+a)?)\s+/i)[0];
    if (primaryHead && primaryHead !== title) {
      const headMatch = recipeCategories.find(([, pattern]) => pattern.test(primaryHead));
      if (headMatch) return headMatch[0];
    }
    const titleMatch = recipeCategories.find(([, pattern]) => pattern.test(title));
    if (titleMatch) return titleMatch[0];
  }
  const cuisine = recipe?.cuisine || '';
  if (cuisine) {
    const cuisineMatch = cuisineCategories.find(([, pattern]) => pattern.test(cuisine));
    if (cuisineMatch) return cuisineMatch[0];
  }
  return 'From the community';
}

function presentRecipe(recipe) {
  const ownImageUrl = recipeImageUrl(recipe);
  const categoryName = classifyRecipe(recipe);
  const fallbackImageUrl = `/resources/images/recipes/${categoryPhotos[categoryName]}.jpg`;
  const illustrativePhoto = !ownImageUrl;
  const imageUrl = ownImageUrl || fallbackImageUrl;
  const hasTotalTime = recipe.prep_time != null || recipe.cook_time != null;
  const recipeText = recipe.recipe_type === 'official'
    ? recipeCopyForDisplay
    : value => typeof value === 'string' ? value : null;
  return {
    ...recipe,
    description: recipeText(recipe.description),
    directions: recipeText(recipe.directions),
    image_url: imageUrl,
    fallbackImageUrl,
    categoryName,
    illustrativePhoto,
    photoSource: ownImageUrl && recipe.recipe_type === 'official' ? externalRecipeImageUrl(recipe.image_source_url) : null,
    author: recipe.author || 'PlateShare',
    authorUrl: recipe.author ? `/profile/${encodeURIComponent(recipe.author)}` : null,
    hasTotalTime,
    totalMinutes: hasTotalTime ? Number(recipe.prep_time || 0) + Number(recipe.cook_time || 0) : null,
    ...nutritionForDisplay(recipe),
  };
}

module.exports = { presentRecipe, recipeCopyForDisplay, classifyRecipe };
