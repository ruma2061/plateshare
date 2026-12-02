const { test } = require('node:test');
const assert = require('node:assert/strict');
const { presentRecipe, recipeCopyForDisplay, classifyRecipe } = require('../src/recipes/presentation');
const { applySchema, createDatabase } = require('./helpers/database');

test('recipe reading copy hides source metadata and raw URLs without altering useful text', () => {
  for (const source of ['Source: food52.com/recipes/123', 'Source: https://www.food.com/recipe/123', 'Source: www.food.com/recipe/123']) {
    assert.equal(recipeCopyForDisplay(source), null);
    assert.equal(recipeCopyForDisplay(`A family favorite.\n${source}`), 'A family favorite.');
  }
  assert.equal(recipeCopyForDisplay('Use fresh basil.\nSimmer for 5 minutes.'), 'Use fresh basil.\nSimmer for 5 minutes.');
  assert.equal(recipeCopyForDisplay('Source: my grandmother.'), 'Source: my grandmother.');
  assert.equal(recipeCopyForDisplay('Read https://example.com/recipe for more.'), 'Read  for more.');
});

test('stored recipe photos take priority and missing or unsafe images stay empty instead of reusing stock photos', () => {
  const title = 'Pasta for dinner';
  const imageUrl = 'https://example.com/dinner.jpg';
  assert.equal(presentRecipe({ title, image_url: imageUrl }).image_url, imageUrl);
  for (const image_url of [
    undefined, '', 'javascript:alert(1)', 'data:image/svg+xml,test',
    'https://user:password@example.com/dinner.jpg',
    'http://example.com/dinner.jpg',
    'https://localhost/dinner.jpg',
    'https://127.0.0.1/dinner.jpg',
    'https://192.168.1.10/dinner.jpg',
  ]) {
    const recipe = presentRecipe({ title, image_url });
    assert.equal(recipe.image_url, null);
    assert.equal(recipe.photoSource, null);
  }
  assert.equal(presentRecipe({ title: 'Untitled feast' }).image_url, null);
});

test('every seeded catalog recipe has its own real, unique, verified dish photograph', async () => {
  const db = await createDatabase({ seed: true });
  try {
    const recipes = await db.any('SELECT * FROM recipes');
    assert.ok(recipes.length >= 353, 'Keep all verified photographed catalog recipes');
    assert.equal(recipes.filter(row => !row.image_url).length, 0, 'No official catalog recipe may lack a real photo');
    assert.equal(new Set(recipes.map(row => row.image_url)).size, recipes.length, 'Every catalog recipe photo URL must be unique');

    assert.match(recipes.find(row => row.recipe_id === 722)?.image_url ?? '', /pretty-potato-ready-to-eat\.jpg/);
    assert.ok(recipes.some(row => row.title === 'Five-Alarm Lentil Soup'));
    assert.ok(recipes.some(row => row.title === 'Pumpkin Cinnamon Cheesecake' && row.image_url.includes('/img/recipes/')));
    assert.ok(recipes.some(row => row.title === 'Fusilli With Kale-Cashew Pesto' && row.image_url.startsWith('https://images.food52.com/')));
    assert.match(recipes.find(row => row.recipe_id === 558)?.image_url ?? '', /Cranberry-Apple-Stuffing/);
    assert.match(recipes.find(row => row.recipe_id === 790)?.image_url ?? '', /img\.sndimg\.com/);
    assert.match(recipes.find(row => row.recipe_id === 519)?.image_url ?? '', /heston\+pan\+seared\+cod/);
    assert.match(recipes.find(row => row.recipe_id === 252)?.image_url ?? '', /coldrarebeef77099\.jpg/);
    assert.match(recipes.find(row => row.recipe_id === 493)?.image_url ?? '', /Peppered-Sour-Cherry-and-Goat-Cheese-Tarts/);
    assert.match(recipes.find(row => row.recipe_id === 578)?.image_url ?? '', /Rosemary-Crackers/);
    assert.match(recipes.find(row => row.recipe_id === 956)?.image_url ?? '', /creamy-lemon-thyme-chicken\.jpg/);
    assert.match(recipes.find(row => row.recipe_id === 1243)?.image_url ?? '', /chinese-spaghetti\.jpg/);
    assert.match(recipes.find(row => row.recipe_id === 231)?.image_url ?? '', /\/master\/w_1600,c_limit\/turkey-shaped-cupcake-recipe-090617\.jpg$/);
    assert.match(recipes.find(row => row.recipe_id === 371)?.image_url ?? '', /\/master\/w_1600,c_limit\/Dinner-1-2-3-Thai-Meatballs-recipe-14082017\.jpg$/);
    assert.match(recipes.find(row => row.recipe_id === 387)?.image_url ?? '', /\/master\/pass\/237887\.jpg$/);
    assert.match(recipes.find(row => row.recipe_id === 650)?.image_url ?? '', /\/master\/w_1600,c_limit\/anchovy-pasta-with-garlic-breadcrumbs-BA-101416\.jpg$/);
    assert.match(recipes.find(row => row.recipe_id === 873)?.image_url ?? '', /\/master\/w_1600,c_limit\/soy-basted-thin-cut-pork-chops-with-jalapenos-BA-062017\.jpg$/);
    assert.match(recipes.find(row => row.recipe_id === 1044)?.image_url ?? '', /\/master\/pass\/102136\.jpg$/);
    assert.match(recipes.find(row => row.recipe_id === 1087)?.image_url ?? '', /\/master\/w_1600,c_limit\/51264510_salsa-de-chile-morita_1x1\.jpg$/);
    assert.match(recipes.find(row => row.recipe_id === 1212)?.image_url ?? '', /\/master\/w_1600,c_limit\/How-to-Make-Chipotle-Rice-recipe-28082017\.jpg$/);
    assert.equal(recipes.filter(row => /assets\.epicurious\.com\/.*\/16:9\//.test(row.image_url)).length, 0, 'No Epicurious dish photo may remain cropped to 16:9');
    assert.equal(recipes.filter(row => /recipebook\.co\.za/.test(row.image_url)).length, 0, 'No AI-generated scraper photos may remain');
    assert.equal(recipes.find(row => row.recipe_id === 19)?.image_source_url,
      'https://www.allrecipes.com/recipe/236990/chef-johns-barbecue-chicken/');
    assert.equal(recipes.find(row => row.recipe_id === 310), undefined, 'Dead 403 catalog recipe removed');
    assert.equal(recipes.find(row => row.recipe_id === 1113), undefined, 'Dead 404 catalog recipe removed');
    assert.equal(recipes.find(row => row.recipe_id === 397), undefined, 'Illustration-ad cocktail recipe removed');
    assert.equal(recipes.find(row => row.recipe_id === 409), undefined, 'Sideways stovetop Cookpad recipe removed');
    assert.equal(recipes.find(row => row.recipe_id === 505), undefined, 'Plain-pasta photo missing chicken marsala removed');
    assert.equal(recipes.find(row => row.recipe_id === 1147), undefined, 'AI-generated recipebook.co.za scraper recipe removed');
    assert.equal(recipes.find(row => row.recipe_id === 1379), undefined, 'Wrong-recipe jalapeno mac photo removed');

    const sorbet = presentRecipe(recipes.find(row => row.title === 'Watermelon And Vodka Sorbet'));
    assert.match(sorbet.image_url ?? '', /^https:\/\/api\.photon\.aremedia\.net\.au\//);
    assert.match(sorbet.photoSource, /^https:\/\/www\.nzwomansweeklyfood\.co\.nz\/recipe\//);
    const shortcake = presentRecipe(recipes.find(row => row.recipe_id === 148));
    assert.match(shortcake.image_url ?? '', /2290893\.jpg$/);
    assert.match(shortcake.photoSource, /^https:\/\/www\.allrecipes\.com\/recipe\/218005\//);

    for (const row of recipes) {
      const recipe = presentRecipe(row);
      assert.match(recipe.image_url ?? '', /^https:\/\//, row.title);
      assert.match(recipe.photoSource ?? '', /^https:\/\//, row.title);
      assert.equal(recipe.description, null, row.title);
    }

    await db.none("UPDATE recipes SET image_url = 'https://example.com/replacement.jpg' WHERE recipe_id IN (2, 148, 236)");
    await db.none("INSERT INTO users (username, password_hash) VALUES ('keeper', 'hash')");
    await db.none("INSERT INTO recipes (user_id, title, directions, recipe_type) VALUES (1, 'My Homemade Soup', 'Simmer.', 'user')");
    await applySchema(db.engine);
    const existing = await db.any('SELECT image_url FROM recipes WHERE recipe_id IN (2, 148, 236)');
    assert.deepEqual(existing.map(row => row.image_url), Array(3).fill('https://example.com/replacement.jpg'));
    assert.ok(await db.oneOrNone("SELECT recipe_id FROM recipes WHERE title = 'My Homemade Soup'"), 'User recipes without photos are preserved');
  } finally { await db.engine.close(); }
});

test('zz_017 preserves user-interacted inaccurate catalog recipes while clearing bad photos and honoring custom replacements', async () => {
  const { readFile } = require('node:fs/promises');
  const path = require('node:path');
  const db = await createDatabase({ baseOnly: true, seed: true });
  try {
    const initDir = path.join(__dirname, '../src/init_data');
    const pre017 = [
      'zz_001_nutrition_and_saved_recipes.sql',
      'zz_002_profile_privacy.sql',
      'zz_003_rating_comparisons.sql',
      'zz_004_recipe_comments.sql',
      'zz_005_onboarding.sql',
      'zz_006_persistent_sessions_and_rating_comparisons.sql',
      'zz_007_recipe_photos.sql',
      'zz_008_recipe_ingredient_order.sql',
      'zz_009_catalog_photos.sql',
      'zz_011_catalog_source_photos.sql',
      'zz_012_catalog_photo_matches.sql',
      'zz_013_catalog_photo_matches.sql',
      'zz_014_schema_integrity_and_indexes.sql',
      'zz_015_catalog_photo_fixes_and_matches.sql',
      'zz_016_verified_real_photos_only.sql',
    ];
    for (const file of pre017) {
      await db.engine.exec(await readFile(path.join(initDir, file), 'utf8'));
    }
    await db.none("INSERT INTO users (username, password_hash) VALUES ('saver', 'hash')");
    await db.none('INSERT INTO saved_recipes (user_id, recipe_id) VALUES (1, 397), (1, 1147)');
    await db.none("UPDATE recipes SET image_url = 'https://example.com/custom-mac.jpg' WHERE recipe_id = 1379");
    await db.none("UPDATE recipes SET image_url = 'https://example.com/custom-salsa.jpg' WHERE recipe_id = 1087");

    await db.engine.exec(await readFile(path.join(initDir, 'zz_017_catalog_photo_accuracy_fixes.sql'), 'utf8'));

    const saved397 = await db.one('SELECT image_url, image_source_url FROM recipes WHERE recipe_id = 397');
    assert.deepEqual(saved397, { image_url: null, image_source_url: null }, 'Saved recipe stays in DB with bad illustration cleared');
    const saved1147 = await db.one('SELECT image_url, image_source_url FROM recipes WHERE recipe_id = 1147');
    assert.deepEqual(saved1147, { image_url: null, image_source_url: null }, 'Saved recipe stays in DB with AI-generated scraper photo cleared');
    assert.equal(await db.oneOrNone('SELECT recipe_id FROM recipes WHERE recipe_id = 409'), null, 'Unused sideways stovetop recipe is removed');
    assert.equal(await db.oneOrNone('SELECT recipe_id FROM recipes WHERE recipe_id = 505'), null, 'Unused inaccurate recipe is removed');
    const custom1379 = await db.one('SELECT image_url FROM recipes WHERE recipe_id = 1379');
    assert.equal(custom1379.image_url, 'https://example.com/custom-mac.jpg', 'Custom replacement photo is preserved');
    const custom1087 = await db.one('SELECT image_url FROM recipes WHERE recipe_id = 1087');
    assert.equal(custom1087.image_url, 'https://example.com/custom-salsa.jpg', 'Custom photo is not overwritten by Epicurious upgrade');
    const upgraded231 = await db.one('SELECT image_url FROM recipes WHERE recipe_id = 231');
    assert.match(upgraded231.image_url, /\/master\/w_1600,c_limit\/turkey-shaped-cupcake-recipe-090617\.jpg$/);
  } finally {
    await db.engine.close();
  }
});

test('classifyRecipe labels compound dish titles accurately without reusing stock photos', () => {
  const cases = [
    ['Apple Pie', 'Pies & tarts'],
    ['Blueberry Pancakes', 'Sweet breakfast'],
    ['Beef Tacos', 'Tacos & Mexican'],
    ['Peppercorn Crusted Pork Tenderloin With Balsamic Cream Sauce', 'BBQ & pork'],
    ['Lime Bbq Chicken With Peach Salsa', 'Poultry'],
    ['Crab Cakes With Fresh Lemon', 'Seafood'],
    ['Non-Alcoholic Chicken Marsala', 'Poultry'],
    ['Champagne Honey Mustard', 'Sauces & dressings'],
    ['Cheese-Garlic Biscuits(Just Like Red Lobster\'s)', 'Breads & baking'],
    ['Rib Eyes With Gravy And Vegetables', 'Steaks & roasts'],
    ['Egg Salad and Green Bean Sandwiches', 'Sandwiches & wraps'],
    ['Mini Cheeseburger Salad With Yellow Mustard Vinaigrette', 'Fresh salads'],
    ['Maple-Pumpkin Bread Pudding', 'Chilled desserts'],
    ['Ukrainian Chernihivskiy Borshch with Apples and Beans', 'Soups & stews'],
    ['Four-Cheese Vegetable Calzoni', 'Pizza'],
  ];
  for (const [title, expectedCategory] of cases) {
    assert.equal(classifyRecipe({ title }), expectedCategory, title);
    assert.equal(presentRecipe({ title }).image_url, null, `${title} must not reuse a stock photo`);
  }
});
