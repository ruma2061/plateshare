const { test } = require('node:test');
const assert = require('node:assert/strict');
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
