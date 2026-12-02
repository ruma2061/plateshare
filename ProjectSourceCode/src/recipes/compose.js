const { renderError } = require('../lib/http');
const { getIngredients, addIngredients } = require('./ingredients');
const {
  PHOTO_ERROR, receiveRecipePhoto, encodeRecipePhoto,
  externalRecipeImageUrl, recipeImageUrl, storeRecipePhoto,
} = require('./photo');

const INGREDIENT_LIMIT = 40;
const recipeFields = ['title', 'description', 'cuisine', 'directions', 'prep_time', 'cook_time', 'servings', 'image_url'];
const ingredientFields = ['name', 'quantity', 'unit', 'notes'];
const recipeLengths = { title: 150, description: 2000, cuisine: 100, directions: 10000, ingredients: 5000, image_url: 2048 };
const ingredientLengths = { name: 100, unit: 30, notes: 500 };
const read = value => typeof value === 'string' ? value.trim() : '';
const validOptionalInt = (raw, min, max) => raw === '' || (/^\d+$/.test(raw) && Number(raw) >= min && Number(raw) <= max);
const isValidQuantity = value => /^\d+(?:\.\d{1,2})?$/.test(value)
  && Number.isFinite(Number(value))
  && Number(value) <= 99999999.99;

function readIngredients(body) {
  // Repeated form keys support all 40 rows without indexed body-parser limits.
  const columns = ingredientFields.map(field => body[`ingredient_${field}`] ?? []);
  const lists = columns.map(column => Array.isArray(column) ? column : [column]);
  const rowCount = Math.max(...lists.map(list => list.length));
  const invalid = lists.some(list => (list.length && list.length !== rowCount) ||
    list.some(value => typeof value !== 'string'));
  const rows = Array.from({ length: rowCount }, (_, index) => Object.fromEntries(
    ingredientFields.map((field, column) => [field, read(lists[column][index])])));
  while (rows.length && !Object.values(rows.at(-1)).some(Boolean)) {
    rows.pop();
  }
  return { rows, invalid };
}

function parseRecipeForm(body) {
  const { rows, invalid } = readIngredients(body);
  const form = {
    ...Object.fromEntries(recipeFields.map(field => [field, read(body[field])])),
    ingredients: read(body.ingredients),
    ingredientRows: rows,
    remove_photo: body.remove_photo === '1',
  };

  const structured = new Map();
  let duplicateStructuredIndex = -1;
  for (const [rowIndex, row] of rows.entries()) {
    if (!row.name) continue;
    const key = row.name.toLowerCase();
    if (structured.has(key)) {
      if (duplicateStructuredIndex === -1) duplicateStructuredIndex = rowIndex;
    } else {
      structured.set(key, row);
    }
  }

  const names = form.ingredients.split(/\r?\n/).map(name => name.trim()).filter(Boolean);
  const merged = new Map();
  for (const [key, row] of structured) {
    merged.set(key, {
      name: row.name,
      quantity: row.quantity || null,
      unit: row.unit || null,
      notes: row.notes || null,
    });
  }
  for (const name of names) {
    const key = name.toLowerCase();
    if (!merged.has(key)) {
      merged.set(key, { name, quantity: null, unit: null, notes: null });
    }
  }
  const ingredients = [...merged.values()];

  let error;
  let field;
  const ingredient = 'ingredient_name[]';
  const missingName = rows.findIndex(row => !row.name && Object.values(row).some(Boolean));
  const invalidQuantity = rows.findIndex(({ quantity }) => quantity && !isValidQuantity(quantity));
  const fields = [...recipeFields, 'ingredients'].map(name => ({ field: name, value: form[name], limit: recipeLengths[name] }));
  const ingredientInputs = rows.flatMap((row, rowIndex) => ingredientFields.map(name => ({
    field: `ingredient_${name}[]`, index: rowIndex, value: row[name], limit: ingredientLengths[name],
  })));
  const invalidText = [...fields, ...ingredientInputs].find(input =>
    input.value.includes('\0') || (input.limit !== undefined && input.value.length > input.limit));
  let index;
  if (invalid) {
    error = 'Enter a name, quantity, unit, or note in the corresponding ingredient field.';
    field = ingredient;
  } else if (!form.title || !form.directions || !ingredients.length) {
    error = 'Enter a recipe title, at least one ingredient, and directions.';
    field = !form.title ? 'title' : !ingredients.length ? ingredient : 'directions';
  } else if (missingName !== -1) {
    error = 'Enter a name for each ingredient that has a quantity, unit, or note.';
    field = ingredient;
    index = missingName;
  } else if (duplicateStructuredIndex !== -1) {
    error = 'Combine rows with the same ingredient name.';
    field = ingredient;
    index = duplicateStructuredIndex;
  } else if (invalidText || names.some(name => name.length > ingredientLengths.name)) {
    error = invalidText?.value.includes('\0') ? 'Fields cannot contain null characters.'
      : 'One or more fields exceed the allowed length.';
    field = invalidText?.field || 'ingredients';
    index = invalidText?.index;
  } else if (rows.length > INGREDIENT_LIMIT || ingredients.length > INGREDIENT_LIMIT) {
    error = `Enter up to ${INGREDIENT_LIMIT} ingredients.`;
    field = names.length > 0 ? 'ingredients' : ingredient;
  } else if (invalidQuantity !== -1) {
    error = 'Enter ingredient quantities as numbers from 0 to 99999999.99 with up to two decimal places.';
    field = 'ingredient_quantity[]';
    index = invalidQuantity;
  } else if (!validOptionalInt(form.prep_time, 0, 10080) ||
    !validOptionalInt(form.cook_time, 0, 10080) || !validOptionalInt(form.servings, 1, 1000)) {
    error = 'Enter valid preparation time, cooking time, and serving counts.';
    field = !validOptionalInt(form.prep_time, 0, 10080) ? 'prep_time'
      : !validOptionalInt(form.cook_time, 0, 10080) ? 'cook_time' : 'servings';
  } else if (form.image_url && !externalRecipeImageUrl(form.image_url)) {
    error = 'Image URL must be a valid public HTTPS URL.';
    field = 'image_url';
  }

  return { form, ingredients, error, field, index };
}

function recipeValues(form, imageUrl) {
  return [
    form.title, form.description || null, form.directions, form.cuisine || null,
    form.prep_time === '' ? null : Number(form.prep_time),
    form.cook_time === '' ? null : Number(form.cook_time),
    form.servings === '' ? null : Number(form.servings),
    imageUrl,
  ];
}

function registerRecipeComposeRoutes(router, { db, verifyCsrf, loadRecipe, asyncRoute }) {
  const requireAuthor = (req, res, next) => {
    if (req.recipe.user_id !== req.session.user.user_id) {
      return renderError(req, res, {
        status: 403,
        title: 'Forbidden',
        message: 'Only the recipe author can edit this recipe.',
      });
    }
    return next();
  };

  function renderForm(req, res, { form = {}, error, field, index } = {}) {
    const isEdit = Boolean(req.recipeId);
    const recipePath = isEdit ? `/recipes/${req.recipeId}` : null;
    return res.render('pages/new-recipe', {
      title: isEdit ? 'Edit recipe' : 'Post a Recipe',
      isEdit, recipePath, error, field, index: index ?? 0,
      selectPhotoAgain: Boolean(error && (req.recipePhotoAttempted || req.file)),
      action: isEdit ? `${recipePath}/edit` : '/recipes/new',
      currentPhoto: recipeImageUrl(req.recipeRecord),
      ingredientLimit: INGREDIENT_LIMIT,
      form: { ...form, ingredientRows: form.ingredientRows?.length ? form.ingredientRows : [{}] },
    });
  }

  const saveRecipe = isEdit => asyncRoute(async (req, res) => {
    const { form, ingredients, error, field, index } = parseRecipeForm(req.body || {});
    if (req.recipePhotoUploadError) {
      const errorField = req.recipePhotoUploadError === PHOTO_ERROR ? 'recipe_photo' : undefined;
      return renderForm(req, res.status(400), { form, error: req.recipePhotoUploadError, field: errorField });
    }
    if (isEdit && form.remove_photo && req.file) {
      return renderForm(req, res.status(400), {
        form,
        error: 'Choose either to remove the current photo or upload a new photo, not both.',
        field: 'recipe_photo',
      });
    }
    if (error) return renderForm(req, res.status(400), { form, error, field, index });

    let photo;
    if (req.file) {
      try {
        photo = await encodeRecipePhoto(req.file);
      } catch (photoError) {
        return renderForm(req, res.status(400), { form, error: photoError.message, field: 'recipe_photo' });
      }
    }

    const userId = req.session.user.user_id;
    const imageUrl = photo ? null : (externalRecipeImageUrl(form.image_url) || null);
    const changePhoto = Boolean(photo || form.remove_photo || imageUrl);
    const values = recipeValues(form, imageUrl);
    let recipe;
    try {
      recipe = await db.tx(async t => {
        if (isEdit) {
          // Taking the owner-guarded row lock first serializes edits of the same recipe.
          const updated = await t.oneOrNone(`UPDATE recipes SET title = $1, description = $2, directions = $3,
            cuisine = $4, prep_time = $5, cook_time = $6, servings = $7,
            image_url = CASE WHEN $11 THEN $8 ELSE image_url END
            WHERE recipe_id = $9 AND user_id = $10 RETURNING recipe_id`, [...values, req.recipeId, userId, changePhoto]);
          if (!updated) return null;
          await t.none('DELETE FROM recipe_ingredients WHERE recipe_id = $1', [updated.recipe_id]);
          await addIngredients(t, updated.recipe_id, ingredients);
          if (photo) await storeRecipePhoto(t, updated.recipe_id, photo);
          else if (changePhoto) await t.none('DELETE FROM recipe_photos WHERE recipe_id = $1', [updated.recipe_id]);
          return updated;
        }

        const created = await t.one(`INSERT INTO recipes
          (title, description, directions, cuisine, prep_time, cook_time, servings, image_url, user_id, recipe_type)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'user') RETURNING recipe_id`, [...values, userId]);
        await addIngredients(t, created.recipe_id, ingredients);
        if (photo) await storeRecipePhoto(t, created.recipe_id, photo);
        return created;
      });
    } catch (dbError) {
      console.error('Unable to save recipe:', dbError.code || dbError.message);
      return renderForm(req, res.status(500), { form, error: 'Unable to save your recipe. Please try again.' });
    }

    if (!recipe) {
      return renderError(req, res, { status: 404, title: 'Recipe not found', message: 'Recipe not found.' });
    }
    return res.redirect(303, `/recipes/${recipe.recipe_id}${isEdit ? '' : '#rating'}`);
  });

  router.get('/recipes/new', (req, res) => renderForm(req, res));
  router.post('/recipes/new', receiveRecipePhoto, verifyCsrf, saveRecipe(false));
  router.get('/recipes/:recipeId/edit', loadRecipe, requireAuthor, asyncRoute(async (req, res) => {
    const form = Object.fromEntries(recipeFields.filter(field => field !== 'image_url')
      .map(field => [field, req.recipeRecord[field]]));
    form.image_url = externalRecipeImageUrl(req.recipeRecord.image_url) || '';
    const ingredientRows = await getIngredients(db, req.recipeId);
    return renderForm(req, res, { form: { ...form, ingredientRows } });
  }));
  router.post('/recipes/:recipeId/edit', loadRecipe, requireAuthor, receiveRecipePhoto, verifyCsrf, saveRecipe(true));

  router.post('/recipes/:recipeId/delete', verifyCsrf, loadRecipe, requireAuthor, asyncRoute(async (req, res) => {
    const deleted = await db.oneOrNone(
      'DELETE FROM recipes WHERE recipe_id = $1 AND user_id = $2 RETURNING recipe_id',
      [req.recipeId, req.session.user.user_id]
    );
    if (!deleted) {
      return renderError(req, res, { status: 404, title: 'Recipe not found', message: 'Recipe not found.' });
    }
    return res.redirect(303, `/profile/${encodeURIComponent(req.session.user.username)}`);
  }));
}

module.exports = { registerRecipeComposeRoutes };
