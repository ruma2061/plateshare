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
const validQuantity = value => /^(?:\d{1,30}(?:\.\d{1,5})?|\.\d{1,5})$/.test(value);
const validRequest = value => typeof value === 'string' && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/.test(value);

function formItem(body, previous = {}) {
  const limits = { name: 100, quantity: 37, unit: 30, notes: 2000 };
  const fields = Object.keys(limits);
  const values = Object.fromEntries(fields.map(field => [field, read(body[field])]));
  const invalidField = fields.find(field => values[field] !== previous[field] &&
    ((body[field] !== undefined && typeof body[field] !== 'string') || values[field].includes('\0') ||
      values[field].length > limits[field]));
  if (invalidField) return { values, field: invalidField, error: 'Check the length and characters of this field.' };
  if (!values.name) return { values, field: 'name', error: 'Enter an ingredient name.' };
  if (values.quantity && values.quantity !== previous.quantity && !validQuantity(values.quantity)) {
    return { values, field: 'quantity', error: 'Enter a nonnegative quantity with up to five decimal places.' };
  }
  return { values };
}

function itemValues(userId, item, bought) {
  const unit = read(item.unit);
  const normalizedUnit = unit.toLowerCase();
  const quantity = item.quantity === '' ? null : item.quantity;
  return [userId, item.name.trim(), quantity, unit || null, unitKeys.get(normalizedUnit) || normalizedUnit,
    read(item.notes) || null, bought];
}

function matchingItem(db, values, exceptId = 0) {
  return db.oneOrNone(`SELECT item_id FROM shopping_list_items
    WHERE user_id = $1 AND LOWER(name) = LOWER($2) AND unit_key = $5 AND COALESCE(notes, '') = COALESCE($6, '')
      AND (quantity IS NULL) = ($3::numeric IS NULL) AND bought = $7 AND item_id <> $8`, [...values, exceptId]);
}

function combineItem(db, userId, itemId, quantity) {
  return db.none(`UPDATE shopping_list_items SET quantity = quantity + $3::numeric, version = version + 1
    WHERE user_id = $1 AND item_id = $2`, [userId, itemId, quantity]);
}

async function addItem(db, userId, item, bought = false) {
  const values = itemValues(userId, item, bought);
  const match = await matchingItem(db, values);
  if (match) return combineItem(db, userId, match.item_id, values[2]);
  return db.none(`INSERT INTO shopping_list_items (user_id, name, quantity, unit, unit_key, notes, bought)
    VALUES ($1, $2, $3, $4, $5, $6, $7)`, values);
}

async function updateItem(db, userId, itemId, item, bought) {
  const values = itemValues(userId, item, bought);
  const duplicate = await matchingItem(db, values, itemId);
  if (duplicate) {
    await db.none('DELETE FROM shopping_list_items WHERE user_id = $1 AND item_id = $2', [userId, itemId]);
    return combineItem(db, userId, duplicate.item_id, values[2]);
  }
  return db.none(`UPDATE shopping_list_items SET name = $2, quantity = $3, unit = $4, unit_key = $5, notes = $6,
    bought = $7, version = version + 1 WHERE user_id = $1 AND item_id = $8`, [...values, itemId]);
}

function registerShoppingListRoutes(router, { db, verifyCsrf, asyncRoute }) {
  const changed = res => res.redirect(303, `${listPath}?updated=1`);
  const unavailable = (res, message) => res.status(404).render('pages/recipe-error', { message });

  async function renderList(req, res, { error, field, itemId, fields } = {}) {
    const rows = await db.any(`SELECT item_id, name, TRIM_SCALE(quantity)::text AS quantity, unit, notes, bought, version
      FROM shopping_list_items WHERE user_id = $1 ORDER BY bought, LOWER(name), item_id`, [req.session.user.user_id]);
    res.set('Cache-Control', 'private, no-store');
    return res.render('pages/shopping-list', {
      title: 'Shopping list', listPath, error, field, errorForm: itemId ? `shopping-edit-${itemId}` : 'shopping-add',
      updated: req.method === 'GET' && req.query.updated === '1',
      requestId: randomUUID(), fields: itemId ? {} : fields,
      items: rows.map(row => ({ ...row, editing: row.item_id === itemId, fields: row.item_id === itemId && fields ? fields : row })),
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

  const loadItem = (db, userId, itemId) => db.oneOrNone(`SELECT name, TRIM_SCALE(quantity)::text AS quantity, unit, notes, bought, version
    FROM shopping_list_items WHERE user_id = $1 AND item_id = $2`, [userId, itemId]);
  const staleItem = (req, res, itemId) => renderList(req, res.status(409), {
    itemId, error: 'This item changed since you opened the list. Review it and try again.',
  });

  router.param('shoppingItemId', (req, res, next, value) => {
    if (!/^[1-9]\d{0,9}$/.test(value) || Number(value) > 2147483647) return unavailable(res, 'Item not found.');
    req.shoppingItemId = Number(value);
    next();
  });

  router.get(listPath, asyncRoute((req, res) => renderList(req, res)));
  router.post(listPath, verifyCsrf, asyncRoute(async (req, res) => {
    const { error, field, values } = formItem(req.body);
    if (error || !validRequest(req.body.requestId)) {
      return renderList(req, res.status(400), { error: error || 'Please try adding the item again.', field, fields: values });
    }
    await changeList(req, async (t, userId) => {
      if (await recordSubmission(t, userId, req.body.requestId)) {
        await addItem(t, userId, values);
      }
    });
    return changed(res);
  }));

  router.post(`${listPath}/:shoppingItemId/edit`, verifyCsrf, asyncRoute(async (req, res) => {
    const itemId = req.shoppingItemId;
    const outcome = await changeList(req, async (t, userId) => {
      const item = await loadItem(t, userId, itemId);
      if (!item) return 'missing';
      if (req.body.version !== String(item.version)) return 'stale';
      const { error, field, values } = formItem(req.body, item);
      if (error) return { error, field, fields: values };
      await updateItem(t, userId, itemId, values, item.bought);
      return 'saved';
    });
    if (outcome === 'missing') return unavailable(res, 'Item not found.');
    if (outcome === 'stale') return staleItem(req, res, itemId);
    if (outcome.error) return renderList(req, res.status(400), { ...outcome, itemId });
    return changed(res);
  }));

  router.post(`${listPath}/:shoppingItemId/check`, verifyCsrf, asyncRoute(async (req, res) => {
    if (!['0', '1'].includes(req.body.bought)) return res.sendStatus(400);
    const bought = req.body.bought === '1';
    const itemId = req.shoppingItemId;
    const outcome = await changeList(req, async (t, userId) => {
      const item = await loadItem(t, userId, itemId);
      if (!item) return 'missing';
      if (item.bought === bought) return 'saved';
      if (req.body.version !== String(item.version)) return 'stale';
      await updateItem(t, userId, itemId, item, bought);
      return 'saved';
    });
    if (outcome === 'stale') return staleItem(req, res, itemId);
    return outcome === 'saved' ? changed(res) : unavailable(res, 'Item not found.');
  }));

  router.post(`${listPath}/:shoppingItemId/remove`, verifyCsrf, asyncRoute(async (req, res) => {
    const itemId = req.shoppingItemId;
    const outcome = await changeList(req, async (t, userId) => {
      const item = await loadItem(t, userId, itemId);
      if (!item) return 'missing';
      if (req.body.version !== String(item.version)) return 'stale';
      await t.none('DELETE FROM shopping_list_items WHERE user_id = $1 AND item_id = $2', [userId, itemId]);
      return 'saved';
    });
    if (outcome === 'stale') return staleItem(req, res, itemId);
    return outcome === 'saved' ? changed(res) : unavailable(res, 'Item not found.');
  }));

  router.post('/recipes/:recipeId/shopping-list', verifyCsrf, asyncRoute(async (req, res) => {
    const { requestId, source, servings, have } = req.body;
    const pantry = source === 'pantry' && await parsePantryInput(db, have);
    if (!validRequest(requestId) || !['pantry', 'cook'].includes(source) ||
        (pantry && (pantry.invalid || !pantry.names.length))) {
      return res.status(400).render('pages/recipe-error', { message: 'Return to Pantry or Cook mode and try adding the ingredients again.' });
    }
    const outcome = await changeList(req, async (t, userId) => {
      const locked = await t.oneOrNone('SELECT recipe_id FROM recipes WHERE recipe_id = $1 FOR SHARE', [req.recipeId]);
      if (!locked) return 'missing';
      const recipe = await t.oneOrNone(`SELECT r.servings FROM recipes r LEFT JOIN users u ON u.user_id = r.user_id
        WHERE r.recipe_id = $2 AND ${recipeVisibility}`, [userId, req.recipeId]);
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
