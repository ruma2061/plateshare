const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { createDatabase } = require('./helpers/database');
const { createSite } = require('./helpers/site');
const { getCart } = require('../src/recipes/shopping');
const { cartMeasure } = require('../src/recipes/cartMeasure');
const { createShoppingLink } = require('../src/recipes/instacart');

let db, site, alice, requests, fail;
const destination = 'https://www.instacart.com/store/shopping_lists/123';
before(async () => {
  db = await createDatabase();
  site = await createSite(db, { instacart: { apiKey: 'test-key', environment: 'development',
    fetchImpl: async (url, options) => {
      requests.push({ url, options });
      return Response.json({ products_link_url: destination }, { status: fail ? 503 : 200 });
    } } });
});
after(async () => { await site?.close(); await db?.engine.close(); });
beforeEach(async () => {
  requests = [];
  fail = false;
  await db.engine.exec(`TRUNCATE users, ingredients, recipes RESTART IDENTITY CASCADE;
    INSERT INTO users (username, password_hash, is_private) VALUES ('alice','hash',false),('bob','hash',true);
    INSERT INTO recipes (user_id,title,directions,servings) VALUES
      (1,'Soup','Cook',2),(1,'Salad','Mix',4),(2,'Private recipe','Cook',1);
    INSERT INTO ingredients (name) VALUES (' Lime '),('Oil'),('Salt'),('lime'),('Flour');
    INSERT INTO recipe_ingredients (recipe_id,ingredient_id,quantity,unit,notes) VALUES
      (1,1,1,null,null),(1,2,0.25,'cup',null),(1,3,null,null,'to taste'),
      (2,4,2,null,null),(2,2,1,'tablespoon',null),(2,3,null,null,'to taste'),
      (3,5,2,'cup',null);
    INSERT INTO planned_meals (user_id,recipe_id,meal_date,slot,servings) VALUES
      (1,1,'2026-12-02','lunch',4),(1,2,'2026-12-02','dinner',2),(2,3,'2026-12-02','dinner',1);`);
  alice = await site.client(1);
});

const post = (path, pairs, client = alice) => client.request('/cart' + path,
  new URLSearchParams([['_csrf', client.token], ...pairs]));
const add = () => post('/recipes/1/add', [['servings','4'], ['ingredient','1'], ['ingredient','2'], ['ingredient','3']]);
const change = (id, action) => post('/items/' + id, [['action',action]]);
const review = async () => (await (await alice.request('/cart/checkout')).text()).match(/name="confirm" value="([a-f0-9]{64})"/)[1];

test('only signed-in visitors see cart navigation and can open the cart', async () => {
  const guest = await site.client();
  for (const path of ['/login', '/register']) {
    const html = await (await guest.request(path)).text();
    assert.doesNotMatch(html, /href="\/cart"|data-cart-count|cart-count\.js/);
  }
  for (const path of ['/cart', '/cart/checkout', '/cart/count']) {
    assert.equal((await guest.request(path)).headers.get('location'), '/login');
  }
  assert.match(await (await alice.request('/recipes/1')).text(), /href="\/cart"/);
});

test('every selected ingredient is a catalog row from the chosen recipe, enforced by the database', async () => {
  assert.equal((await add()).status, 303);
  const cartIds = await db.any('SELECT ingredient_id FROM shopping_cart_items ORDER BY ingredient_id');
  assert.deepEqual(cartIds, await db.any('SELECT i.ingredient_id FROM ingredients i JOIN recipe_ingredients ri USING (ingredient_id) WHERE recipe_id = 1 ORDER BY ingredient_id'));
  await assert.rejects(db.none("INSERT INTO shopping_cart_items (user_id,ingredient_id,unit,quantity) VALUES (1,999,'each',1)"), { code: '23503' });
  for (const bad of ['5', '999']) {
    assert.equal((await post('/recipes/1/add', [['servings','1'], ['ingredient','1'], ['ingredient', bad]])).status, 404);
  }
  assert.equal((await getCart(db, 1)).length, 3);
  assert.equal((await post('/recipes/1/add', [['servings','2']])).status, 400);
  assert.equal((await post('/recipes/3/add', [['servings','1'], ['ingredient','5']])).status, 404);
  assert.equal((await alice.request('/cart/recipes/1/add', { servings: 1, ingredient: 1 })).status, 403);
});

test('planner selection scales and combines matching amounts, retaining ordered sources and distinct units and notes', async () => {
  assert.equal((await post('/meals', [])).status, 400);
  assert.equal((await post('/meals', [['meal','1'], ['meal','3']])).status, 404);
  assert.equal((await getCart(db, 1)).length, 0);
  assert.equal((await post('/meals', [['meal','2'], ['meal','1']])).status, 303);
  const items = await getCart(db, 1);
  assert.equal(items.length, 5);
  const lime = items.find(row => row.name.toLowerCase() === 'lime');
  assert.equal(lime.quantity, '3');
  assert.deepEqual(lime.sources.map(s => [s.title, s.meal_date, s.slot, s.servings]),
    [['Salad','2026-12-02','dinner',2], ['Soup','2026-12-02','lunch',4]]);
  assert.deepEqual(items.filter(i => i.name === 'Oil').map(i => [i.quantity,i.unit]),
    [['0.5','tablespoon'], ['0.5','cup']]);
  assert.equal(items.filter(i => i.name === 'Salt').length, 2);
  const html = await (await alice.request('/planner?view=week&date=2026-12-02')).text();
  assert.match(html, /name="meal" value="1" form="cart-meals"/);
});

test('cart controls, pantry selections, filters, header count and deletion stay private and survive refresh', async () => {
  await add();
  const [lime] = await getCart(db,1);
  await change(lime.item_id,'increase');
  assert.equal((await getCart(db,1))[0].quantity, '3');
  await change(lime.item_id,'decrease');
  assert.equal((await getCart(db,1))[0].quantity, '2');
  const recipe = await (await alice.request('/recipes/1?have=oil')).text();
  assert.match(recipe, /name="ingredient" value="2"\s*>\s*Oil · Already have/);
  await post('/pantry', [['have','Oil']]);
  await change(lime.item_id,'owned');
  const html = await (await alice.request('/cart?view=needed')).text();
  assert.match(html, /data-cart-count>1</);
  assert.deepEqual(await (await alice.request('/cart/count')).json(), { count: 1 });
  assert.match(html, /<h2 class="h5">Salt</);
  assert.doesNotMatch(html, /<h2 class="h5">Oil</);
  await change(lime.item_id,'needed');
  const bob = await site.client(2);
  await post('/items/' + lime.item_id, [['action','remove']], bob);
  assert.equal((await getCart(db,1)).length, 3);
  assert.deepEqual(await getCart(db,2), []);
  await change(lime.item_id,'remove');
  assert.equal((await getCart(db,1)).length, 2);
});

test('checkout binds confirmation to the current needed quantities, retries safely and reuses the link', async () => {
  await add();
  const original = await review();
  const [lime,oil] = await getCart(db,1);
  await change(lime.item_id,'increase');
  await change(oil.item_id,'owned');
  assert.equal((await post('/checkout', [['confirm',original]])).status, 409);
  assert.equal(requests.length, 0);
  const confirmed = [['confirm',await review()]];
  fail = true;
  assert.equal((await post('/checkout', confirmed)).status, 503);
  fail = false;
  assert.equal((await post('/checkout', confirmed)).headers.get('location'), destination);
  assert.equal((await post('/checkout', confirmed)).headers.get('location'), destination);
  assert.equal(requests.length, 2);
  const { url, options } = requests[1];
  assert.equal(url, 'https://connect.dev.instacart.tools/idp/v1/products/products_link');
  assert.equal(options.headers.Authorization, 'Bearer test-key');
  const items = JSON.parse(options.body).line_items;
  assert.deepEqual(items.map(i => i.name), ['Lime','Salt']);
  assert.deepEqual(items[0].line_item_measurements, [{ quantity: 3, unit: 'each' }]);
  assert.equal((await getCart(db,1)).length, 3);
});

test('legacy ingredient lines with fractions scale while ambiguous amounts stay separate', () => {
  assert.deepEqual(cartMeasure({ name: 'olive oil', notes: '1 1/2 cups olive oil' }), { quantity: 1.5, unit: 'cup', note: null });
  assert.equal(cartMeasure({ name: 'garlic', notes: '1-2 cloves of garlic' }).quantity, undefined);
});

test('checkout rejects untrusted destinations and missing credentials', async () => {
  await assert.rejects(createShoppingLink([], { apiKey: '' }));
  await assert.rejects(createShoppingLink([], { apiKey: 'test', fetchImpl: async () =>
    Response.json({ products_link_url: 'https://instacart.com.example.org/list' }) }));
});
