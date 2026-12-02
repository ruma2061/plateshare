const { test } = require('node:test');
const assert = require('node:assert/strict');
const { existsSync } = require('node:fs');
const path = require('node:path');
const { presentRecipe, recipeCopyForDisplay } = require('../src/recipes/presentation');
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

test('stored recipe photos take priority and missing or unsafe images use category photos', () => {
  const title = 'Pasta for dinner';
  const imageUrl = 'https://example.com/dinner.jpg';
  assert.equal(presentRecipe({ title, image_url: imageUrl }).image_url, imageUrl);
  assert.equal(presentRecipe({ title, image_url: imageUrl }).illustrativePhoto, false);
  for (const image_url of [
    undefined, '', 'javascript:alert(1)', 'data:image/svg+xml,test',
    'https://user:password@example.com/dinner.jpg',
    'http://example.com/dinner.jpg',
    'https://localhost/dinner.jpg',
    'https://127.0.0.1/dinner.jpg',
    'https://192.168.1.10/dinner.jpg',
  ]) {
    const recipe = presentRecipe({ title, image_url });
    assert.equal(recipe.image_url, '/resources/images/recipes/pasta.jpg');
    assert.equal(recipe.illustrativePhoto, true);
    assert.equal(recipe.photoSource, null);
  }
  assert.equal(presentRecipe({ title: 'Untitled feast' }).image_url, '/resources/images/recipes/kitchen.jpg');
});

test('curated catalog photos have a matching source and every other recipe gets a category photo', async () => {
  const db = await createDatabase({ seed: true });
  try {
    const recipes = await db.any('SELECT * FROM recipes');
    assert.ok(recipes.length > 1000, 'Verify the complete imported catalog');
    const pictured = recipes.filter(row => row.image_url);
    assert.ok(pictured.length >= 347, 'Include the verified catalog photo batches');
    assert.match(recipes.find(row => row.recipe_id === 722)?.image_url ?? '', /pretty-potato-ready-to-eat\.jpg/);
    assert.equal(recipes.find(row => row.recipe_id === 1147)?.image_source_url,
      'https://recipebook.co.za/recipe/all-american-barbecue-sandwiches');
    assert.ok(pictured.some(row => row.title === 'Five-Alarm Lentil Soup'));
    assert.ok(pictured.some(row => row.title === 'Pumpkin Cinnamon Cheesecake' && row.image_url.includes('/img/recipes/')));
    assert.ok(pictured.some(row => row.title === 'Fusilli With Kale-Cashew Pesto' && row.image_url.startsWith('https://images.food52.com/')));
    const sorbet = presentRecipe(recipes.find(row => row.title === 'Watermelon And Vodka Sorbet'));
    assert.match(sorbet.image_url ?? '', /^https:\/\/api\.photon\.aremedia\.net\.au\//);
    assert.match(sorbet.photoSource, /^https:\/\/www\.nzwomansweeklyfood\.co\.nz\/recipe\//);
    const shortcake = presentRecipe(recipes.find(row => row.recipe_id === 148));
    assert.match(shortcake.image_url ?? '', /2290893\.jpg$/);
    assert.match(shortcake.photoSource, /^https:\/\/www\.allrecipes\.com\/recipe\/218005\//);
    assert.equal(new Set(pictured.map(row => row.image_url)).size, pictured.length);
    for (const row of recipes) {
      const recipe = presentRecipe(row);
      if (row.image_url) {
        assert.match(recipe.photoSource, /^https:\/\//);
        assert.equal(recipe.illustrativePhoto, false);
      } else {
        assert.match(recipe.image_url, /^\/resources\/images\/recipes\/[a-z]+\.jpg$/, row.title);
        assert.equal(recipe.photoSource, null);
        assert.equal(recipe.illustrativePhoto, true);
      }
      assert.equal(recipe.description, null, row.title);
    }
    await db.none("UPDATE recipes SET image_url = 'https://example.com/replacement.jpg' WHERE recipe_id IN (2, 148, 236)");
    await db.none("UPDATE recipes SET description = 'Another source', image_url = NULL WHERE recipe_id = 737");
    await applySchema(db.engine);
    const existing = await db.any('SELECT image_url FROM recipes WHERE recipe_id IN (2, 148, 236)');
    assert.deepEqual(existing.map(row => row.image_url), Array(3).fill('https://example.com/replacement.jpg'));
    assert.equal((await db.one('SELECT image_url FROM recipes WHERE recipe_id = 737')).image_url, null);
  } finally { await db.engine.close(); }
});

test('every local dish photo exists on disk, zz_015 replaces dead URLs, and compound titles pick the right dish photo', async () => {
  const cases = [
    ['Apple Pie', 'pie.jpg'],
    ['Blueberry Pancakes', 'pancakes.jpg'],
    ['Beef Tacos', 'tacos.jpg'],
    ['Peppercorn Crusted Pork Tenderloin With Balsamic Cream Sauce', 'beef.jpg'],
    ['Lime Bbq Chicken With Peach Salsa', 'chicken.jpg'],
    ['Roasted Broccoli', 'vegetables.jpg'],
    ['Fried Bean Cakes', 'vegetables.jpg'],
    ['Crab Cakes With Fresh Lemon', 'seafood.jpg'],
    ['Berry Smoothie', 'smoothie.jpg'],
    ['Hot Chai Latte', 'coffee.jpg'],
    ['Hummus Dip', 'dip.jpg'],
    ['Black Friday Sandwich', 'sandwich.jpg'],
    ['Edamame Burgers', 'burger.jpg'],
    ['Chickenless Noodle Soup', 'soup.jpg'],
    ['Mom\'s Quick Pasta Sauce', 'sauce.jpg'],
    ['Butterscotch Marshmallow Bites', 'cookies.jpg'],
    ['Non-Alcoholic Chicken Marsala', 'chicken.jpg'],
    ['Champagne Honey Mustard', 'sauce.jpg'],
    ['Cheese-Garlic Biscuits(Just Like Red Lobster\'s)', 'bread.jpg'],
    ['Rib Eyes With Gravy And Vegetables', 'steak.jpg'],
    ['Steak in Pizzaiola Sauce', 'steak.jpg'],
    ['Fried Buffalo Wings W/ Blue Cheese Dip', 'chicken.jpg'],
    ['Egg Salad and Green Bean Sandwiches', 'sandwich.jpg'],
    ['Chipotle Raspberry Salad Dressing', 'sauce.jpg'],
    ['Pumpkin Pie Cappuccino (#1 And #2)', 'coffee.jpg'],
    ['Bacon Dbl Cheese Burger Dip', 'dip.jpg'],
    ['Mini Cheeseburger Salad With Yellow Mustard Vinaigrette', 'salad.jpg'],
    ['New Yorkshire Pudding', 'bread.jpg'],
    ['Maple-Pumpkin Bread Pudding', 'dessert.jpg'],
    ['Honey Mustard Pineapple Chicken Salad', 'salad.jpg'],
    ['Randy\'s Egg Rolls', 'dip.jpg'],
    ['Almost Mrs. Fields', 'cookies.jpg'],
    ['Teisen Cymraeg(Ta\'Son Kim Rag)', 'cake.jpg'],
    ['Whole Wheat Date and Nut', 'bread.jpg'],
    ['Lebkuchengewurz', 'sauce.jpg'],
    ['Ukrainian Chernihivskiy Borshch with Apples and Beans', 'soup.jpg'],
    ['Four-Cheese Vegetable Calzoni', 'pizza.jpg'],
  ];
  for (const [title, file] of cases) {
    const presented = presentRecipe({ title });
    assert.equal(presented.image_url, `/resources/images/recipes/${file}`, title);
    assert.equal(presented.fallbackImageUrl, `/resources/images/recipes/${file}`, title);
    assert.ok(existsSync(path.join(__dirname, '../src', presented.fallbackImageUrl)), file);
  }

  const db = await createDatabase({ seed: true });
  try {
    const recipes = await db.any('SELECT * FROM recipes');
    const pictured = recipes.filter(row => row.image_url);
    assert.ok(pictured.length >= 352, 'Includes zz_015 newly verified catalog photos');
    assert.equal(recipes.find(r => r.recipe_id === 310)?.image_url, null, 'Dead 403 URL cleared');
    assert.equal(recipes.find(r => r.recipe_id === 1113)?.image_url, null, 'Dead 404 URL cleared');
    assert.match(recipes.find(r => r.recipe_id === 558)?.image_url ?? '', /Cranberry-Apple-Stuffing/);
    assert.match(recipes.find(r => r.recipe_id === 790)?.image_url ?? '', /img\.sndimg\.com/);
    for (const row of recipes) {
      const presented = presentRecipe(row);
      const localAsset = path.join(__dirname, '../src', presented.fallbackImageUrl);
      assert.ok(existsSync(localAsset), `Missing fallback image ${presented.fallbackImageUrl} for ${row.title}`);
    }
  } finally { await db.engine.close(); }
});
