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
    assert.equal(recipes.find(row => row.recipe_id === 1147)?.image_source_url,
      'https://recipebook.co.za/recipe/all-american-barbecue-sandwiches');
    assert.ok(recipes.some(row => row.title === 'Five-Alarm Lentil Soup'));
    assert.ok(recipes.some(row => row.title === 'Pumpkin Cinnamon Cheesecake' && row.image_url.includes('/img/recipes/')));
    assert.ok(recipes.some(row => row.title === 'Fusilli With Kale-Cashew Pesto' && row.image_url.startsWith('https://images.food52.com/')));
    assert.match(recipes.find(row => row.recipe_id === 558)?.image_url ?? '', /Cranberry-Apple-Stuffing/);
    assert.match(recipes.find(row => row.recipe_id === 790)?.image_url ?? '', /img\.sndimg\.com/);
    assert.match(recipes.find(row => row.recipe_id === 519)?.image_url ?? '', /heston\+pan\+seared\+cod/);
    assert.equal(recipes.find(row => row.recipe_id === 310), undefined, 'Dead 403 catalog recipe removed');
    assert.equal(recipes.find(row => row.recipe_id === 1113), undefined, 'Dead 404 catalog recipe removed');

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
