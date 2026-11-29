const { randomUUID } = require('node:crypto');
const { cookIngredients, servingSelection } = require('./cook');
const { missingPantryIngredients, parsePantryInput } = require('./pantry');
const { recipeVisibility } = require('./visibility');

const listPath = '/my-recipes/shopping-list';
const unitAliases = {
  g: ['g', 'gram', 'grams'], kg: ['kg', 'kilogram', 'kilograms'],
  ml: ['ml', 'milliliter', 'milliliters', 'millilitre', 'millilitres'],
  l: ['l', 'liter', 'liters', 'litre', 'litres'],
  oz: ['oz', 'ounce', 'ounces'], lb: ['lb', 'lbs', 'pound', 'pounds'],
  tsp: ['tsp', 'teaspoon', 'teaspoons'], tbsp: ['tbsp', 'tablespoon', 'tablespoons'],
  cup: ['cup', 'cups'],
};
const unitKeys = new Map(Object.entries(unitAliases).flatMap(([key, names]) => names.map(name => [name, key])));
const read = value => typeof value === 'string' ? value.trim() : '';
const validQuantity = value => /^\d{1,19}(?:\.\d{1,5})?$|^\.\d{1,5}$/.test(value);
const validRequest = value => typeof value === 'string' && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/.test(value);

function formItem(body) {
  const fields = ['name', 'quantity', 'unit', 'notes'];
  const values = Object.fromEntries(fields.map(field => [field, read(body[field])]));
  const { name, quantity, unit, notes } = values;
  const invalid = fields.some(field => body[field] !== undefined && typeof body[field] !== 'string');
  const error = invalid || !name || name.length > 100 || unit.length > 30 || notes.length > 500 ||
    fields.some(field => values[field].includes('\0'))
    ? 'Enter an ingredient name and keep the unit and notes within their limits.'
    : quantity && !validQuantity(quantity) ? 'Enter a nonnegative quantity with up to five decimal places.' : null;
  return { values, error };
}

async function addItem(db, userId, item, bought = false) {
  const unit = read(item.unit);
  const normalizedUnit = unit.toLowerCase();
  await db.none(`INSERT INTO shopping_list_items AS existing (user_id, name, quantity, unit, unit_key, notes, bought)
    VALUES ($1, $2, $3, $4, $5, $6, $7)
    ON CONFLICT (user_id, LOWER(name), unit_key, COALESCE(notes, ''), (quantity IS NULL), bought)
    DO UPDATE SET quantity = existing.quantity + EXCLUDED.quantity`,
  [userId, item.name.trim(), item.quantity, unit || null, unitKeys.get(normalizedUnit) || normalizedUnit,
    read(item.notes) || null, bought]);
}

function registerShoppingListRoutes(router, { db, verifyCsrf, asyncRoute }) {
  const changed = res => res.redirect(303, `${listPath}?updated=1`);
  const unavailable = (res, message) => res.status(404).render('pages/recipe-error', { message });

  async function renderList(req, res, { error, itemId, fields } = {}) {
    const rows = await db.any(`SELECT item_id, name, TRIM_SCALE(quantity)::text AS quantity, unit, notes, bought
      FROM shopping_list_items WHERE user_id = $1 ORDER BY bought, LOWER(name), item_id`, [req.session.user.user_id]);
    res.set('Cache-Control', 'private, no-store');
    return res.render('pages/shopping-list', {
      title: 'Shopping list', listPath, error, updated: req.method === 'GET' && req.query.updated === '1',
      requestId: randomUUID(), fields: itemId ? {} : fields,
      items: rows.map(row => ({ ...row, editing: row.item_id === itemId, fields: row.item_id === itemId ? fields : row })),
    });
  }

  function changeList(req, callback) {
    const userId = req.session.user.user_id;
    return db.tx(async t => {
      // Serialize additions and edits for the same owner, including duplicate submissions.
      await t.one('SELECT user_id FROM users WHERE user_id = $1 FOR NO KEY UPDATE', [userId]);
      return callback(t, userId);
    });
  }

  async function recordSubmission(db, userId, requestId) {
    await db.none(`DELETE FROM shopping_list_submissions WHERE user_id = $1 AND added_at < NOW() - INTERVAL '1 day'`, [userId]);
    return db.oneOrNone(`INSERT INTO shopping_list_submissions (user_id, submission_id) VALUES ($1, $2)
      ON CONFLICT DO NOTHING RETURNING submission_id`, [userId, requestId]);
  }

  router.param('shoppingItemId', (req, res, next, value) => {
    if (!/^[1-9]\d{0,9}$/.test(value) || Number(value) > 2147483647) return unavailable(res, 'Item not found.');
    req.shoppingItemId = Number(value);
    next();
  });

  router.get(listPath, asyncRoute((req, res) => renderList(req, res)));
  router.post(listPath, verifyCsrf, asyncRoute(async (req, res) => {
    const { error, values } = formItem(req.body);
    if (error || !validRequest(req.body.requestId)) {
      return renderList(req, res.status(400), { error: error || 'Please try adding the item again.', fields: values });
    }
    await changeList(req, async (t, userId) => {
      if (await recordSubmission(t, userId, req.body.requestId)) {
        await addItem(t, userId, { ...values, quantity: values.quantity || null });
      }
    });
    return changed(res);
  }));

  router.post(`${listPath}/:shoppingItemId/edit`, verifyCsrf, asyncRoute(async (req, res) => {
    const itemId = req.shoppingItemId;
    const { error, values } = formItem(req.body);
    const outcome = await changeList(req, async (t, userId) => {
      const item = await t.oneOrNone(`SELECT bought FROM shopping_list_items WHERE user_id = $1 AND item_id = $2`, [userId, itemId]);
      if (!item) return 'missing';
      if (error) return 'invalid';
      await t.none('DELETE FROM shopping_list_items WHERE user_id = $1 AND item_id = $2', [userId, itemId]);
      await addItem(t, userId, { ...values, quantity: values.quantity || null }, item.bought);
      return 'saved';
    });
    if (outcome === 'missing') return unavailable(res, 'Item not found.');
    if (outcome === 'invalid') return renderList(req, res.status(400), { error, itemId, fields: values });
    return changed(res);
  }));

  router.post(`${listPath}/:shoppingItemId/check`, verifyCsrf, asyncRoute(async (req, res) => {
    if (!['0', '1'].includes(req.body.bought)) return res.sendStatus(400);
    const bought = req.body.bought === '1';
    const found = await changeList(req, async (t, userId) => {
      const item = await t.oneOrNone(`SELECT name, quantity, unit, notes, bought FROM shopping_list_items
        WHERE user_id = $1 AND item_id = $2`, [userId, req.shoppingItemId]);
      if (!item) return false;
      if (item.bought !== bought) {
        await t.none('DELETE FROM shopping_list_items WHERE user_id = $1 AND item_id = $2', [userId, req.shoppingItemId]);
        await addItem(t, userId, item, bought);
      }
      return true;
    });
    return found ? changed(res) : unavailable(res, 'Item not found.');
  }));

  router.post(`${listPath}/:shoppingItemId/remove`, verifyCsrf, asyncRoute(async (req, res) => {
    const removed = await changeList(req, (t, userId) => t.oneOrNone(`DELETE FROM shopping_list_items
      WHERE user_id = $1 AND item_id = $2 RETURNING item_id`, [userId, req.shoppingItemId]));
    return removed ? changed(res) : unavailable(res, 'Item not found.');
  }));

  router.post('/recipes/:recipeId/shopping-list', verifyCsrf, asyncRoute(async (req, res) => {
    const { requestId, source, servings, have } = req.body;
    const pantry = source === 'pantry' && await parsePantryInput(db, have);
    if (!validRequest(requestId) || !['pantry', 'cook'].includes(source) ||
        (pantry && (pantry.invalid || !pantry.names.length))) {
      return res.status(400).render('pages/recipe-error', { message: 'Return to Pantry or Cook mode and try adding the ingredients again.' });
    }
    const outcome = await changeList(req, async (t, userId) => {
      const recipe = await t.oneOrNone(`SELECT r.servings FROM recipes r LEFT JOIN users u ON u.user_id = r.user_id
        WHERE r.recipe_id = $2 AND ${recipeVisibility} FOR SHARE OF r`, [userId, req.recipeId]);
      if (!recipe) return 'missing';
      const selection = servingSelection(recipe.servings, servings);
      if (source === 'cook' && selection.invalidServings) return 'invalid';
      if (!await recordSubmission(t, userId, requestId)) return 'saved';
      const ingredients = source === 'pantry' ? await missingPantryIngredients(t, req.recipeId, pantry.names)
        : await cookIngredients(t, req.recipeId, selection.scale);
      for (const item of ingredients) {
        const quantity = item.quantity == null ? '' : String(item.quantity);
        await addItem(t, userId, { ...item, quantity: validQuantity(quantity) ? quantity : null });
      }
      return ingredients.length ? 'saved' : 'empty';
    });
    if (outcome === 'missing') return unavailable(res, 'Recipe not found.');
    if (outcome === 'invalid') return res.status(400).render('pages/recipe-error', { message: 'Enter a valid serving count in Cook mode.' });
    return outcome === 'empty' ? res.redirect(303, listPath) : changed(res);
  }));
}

module.exports = { registerShoppingListRoutes };
