const express = require('express');
const { registerKroger } = require('./kroger');
const { createHash } = require('node:crypto');
const auth = require('../middleware/auth');
const { verifyCsrf } = require('../middleware/csrf');
const { CSP_HEADER } = require('../middleware/security');
const { asyncRoute, parsePositiveInt32, renderError } = require('../lib/http');
const { getCart, addRecipe, addMeals } = require('./shopping');
const { createShoppingLink, lineItems } = require('./instacart');
const { parsePantryInput, MAX_INGREDIENTS } = require('./pantry');

function selectedIds(raw) {
  const ids = [...new Set([raw].flat().map(parsePositiveInt32))];
  return ids.includes(null) ? [] : ids;
}

function createCartRouter(db, { instacart, kroger } = {}) {
  const router = express.Router();
  router.use(auth);
  router.use((req, res, next) => req.method === 'POST' ? verifyCsrf(req, res, next) : next());
  const owner = req => req.session.user.user_id;
  const problem = (req, res, message, status = 400) => renderError(req, res, { status, title: 'Shopping cart', message });

  router.get('/count', asyncRoute(async (req, res) => {
    const row = await db.one('SELECT count(*)::int AS count FROM shopping_cart_items WHERE user_id = $1 AND NOT already_have',
      [owner(req)]);
    res.json(row);
  }));

  router.get('/', asyncRoute(async (req, res) => {
    const all = await getCart(db, owner(req));
    const needed = all.filter(item => !item.already_have);
    const filtered = req.query.view === 'needed';
    res.set('Content-Security-Policy', CSP_HEADER.replace("form-action 'self'",
      "form-action 'self' https://kroger.com https://*.kroger.com"));
    res.render('pages/cart', { title: 'Shopping cart', filtered, total: all.length, remaining: needed.length, cartCount: needed.length,
      items: (filtered ? needed : all).map(item => ({ ...item, canDecrease: Number(item.quantity) > 1,
        storeUrl: 'https://www.amazon.com/s?' + new URLSearchParams({ i: 'amazonfresh', k: item.name }) })) });
  }));

  router.post('/recipes/:id/add', asyncRoute(async (req, res) => {
    const ids = selectedIds(req.body.ingredient);
    if (!ids.length) return problem(req, res, 'Select at least one ingredient to add to your cart.');
    const servings = parsePositiveInt32(req.body.servings);
    if (!servings) return problem(req, res, 'Enter a positive serving count.');
    const recipe = parsePositiveInt32(req.params.id);
    if (!recipe || !await addRecipe(db, owner(req), recipe, servings, ids)) {
      return problem(req, res, 'The recipe or a selected ingredient is unavailable.', 404);
    }
    return res.redirect(303, '/cart');
  }));

  router.post('/meals', asyncRoute(async (req, res) => {
    const ids = selectedIds(req.body.meal);
    if (!ids.length) return problem(req, res, 'Select at least one planned meal to generate your grocery list.');
    if (!await addMeals(db, owner(req), ids)) return problem(req, res, 'A selected meal is unavailable.', 404);
    return res.redirect(303, '/cart');
  }));

  router.post('/pantry', asyncRoute(async (req, res) => {
    const { names, error } = parsePantryInput(req.body.have);
    if (error || !names.length || names.length > MAX_INGREDIENTS) {
      return problem(req, res, error || 'Choose one to eight ingredients you already have.');
    }
    await db.none(`UPDATE shopping_cart_items c SET already_have = true FROM ingredients i
      WHERE c.user_id = $1 AND i.ingredient_id = c.ingredient_id AND lower(trim(i.name)) = ANY($2::text[])`,
    [owner(req), names.map(name => name.toLowerCase())]);
    return res.redirect(303, '/cart');
  }));

  router.post('/items/:id', asyncRoute(async (req, res) => {
    const id = parsePositiveInt32(req.params.id);
    const changes = {
      increase: 'SET quantity = quantity + 1', decrease: 'SET quantity = quantity - 1',
      owned: 'SET already_have = true', needed: 'SET already_have = false',
    };
    const action = req.body.action;
    if (!id || typeof action !== 'string' || (action !== 'remove' && !Object.hasOwn(changes, action))) {
      return problem(req, res, 'Choose a valid item and action.');
    }
    const sql = action === 'remove' ? 'DELETE FROM shopping_cart_items' : 'UPDATE shopping_cart_items ' + changes[action];
    await db.none(sql + ' WHERE user_id = $1 AND item_id = $2' + (action === 'decrease' ? ' AND quantity > 1' : ''),
      [owner(req), id]);
    return res.redirect(303, req.body.view === 'needed' ? '/cart?view=needed' : '/cart');
  }));

  async function checkout(req, res) {
    const items = lineItems(await getCart(db, owner(req)));
    if (!items.length) return res.redirect(303, '/cart');
    const fingerprint = createHash('sha256').update(JSON.stringify(items)).digest('hex');
    // Some browsers apply the form action policy to the final redirect as well.
    res.set('Content-Security-Policy', CSP_HEADER.replace("form-action 'self'",
      "form-action 'self' https://instacart.com https://*.instacart.com https://*.instacart.tools"));
    const review = (status, error) => res.status(status).render('pages/cart-confirm', {
      title: 'Review your ingredients', items, fingerprint, error,
    });
    if (req.method === 'GET') return review(200);
    if (req.body.confirm !== fingerprint) return review(409, 'Review the current quantities and confirm your selection.');
    try {
      const cached = req.session.instacartList;
      const url = cached?.fingerprint === fingerprint ? cached.url : await createShoppingLink(items, instacart);
      req.session.instacartList = { fingerprint, url };
      return res.redirect(303, url);
    } catch {
      return review(503, 'Instacart checkout is unavailable. Your cart is saved. Try again later.');
    }
  }
  router.get('/checkout', asyncRoute(checkout));
  router.post('/checkout', asyncRoute(checkout));
  registerKroger(router, db, problem, kroger);
  return router;
}

module.exports = { createCartRouter };
