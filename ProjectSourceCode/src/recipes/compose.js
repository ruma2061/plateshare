const { getIngredients, addIngredients } = require('./ingredients');
const { receiveRecipePhoto, encodeRecipePhoto, externalRecipeImageUrl, recipeImageUrl, storeRecipePhoto } = require('./photo');

const INGREDIENT_LIMIT = 40;
const recipeFields = ['title', 'description', 'cuisine', 'directions', 'prep_time', 'cook_time', 'servings', 'image_url'];
const ingredientFields = ['name', 'quantity', 'unit', 'notes'];
const recipeLengths = { title: 150, description: 2000, cuisine: 100, directions: 10000, ingredients: 5000, image_url: 2048 };
const ingredientLengths = { name: 100, unit: 30, notes: 500 };
const read = value => typeof value === 'string' ? value.trim() : '';
const validOptionalInt = (raw, min, max) => raw === '' || (/^\d+$/.test(raw) && Number(raw) >= min && Number(raw) <= max);

function readIngredients(body) {
  // Repeated form keys support all 40 rows without indexed body-parser limits.
  const columns = ingredientFields.map(field => body[`ingredient_${field}`] ?? []);
  const lists = columns.map(column => Array.isArray(column) ? column : [column]);
  const rowCount = Math.max(...lists.map(list => list.length));
  const invalid = lists.some(list => (list.length && list.length !== rowCount) ||
    list.some(value => typeof value !== 'string'));
  const rows = Array.from({ length: rowCount }, (_, index) => Object.fromEntries(
    ingredientFields.map((field, column) => [field, read(lists[column][index])])));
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
  const filledRows = rows.filter(row => Object.values(row).some(Boolean));
  const structured = new Map(filledRows.map(row => [row.name, row]));
  const names = form.ingredients.split(/\r?\n/).map(name => name.trim()).filter(Boolean);
  const ingredients = [...new Set([...structured.keys(), ...names])].map(name => ({
    name,
    quantity: structured.get(name)?.quantity || null,
    unit: structured.get(name)?.unit || null,
    notes: structured.get(name)?.notes || null,
  }));

  let error;
  let field;
  const ingredient = 'ingredient_name[]';
  const missingName = rows.findIndex(row => !row.name && Object.values(row).some(Boolean));
  const invalidQuantity = rows.findIndex(({ quantity }) => quantity &&
    (!/^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/.test(quantity) || Number(quantity) > 99999999.99));
  const fields = [...recipeFields, 'ingredients'].map(field => ({ field, value: form[field], limit: recipeLengths[field] }));
  const ingredientInputs = rows.flatMap((row, index) => ingredientFields.map(field => ({
    field: `ingredient_${field}[]`, index, value: row[field], limit: ingredientLengths[field],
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
  } else if (structured.size !== filledRows.length) {
    error = 'Combine rows with the same ingredient name.';
    field = ingredient;
    index = rows.findIndex((row, i) => row.name && rows.findIndex(item => item.name === row.name) < i);
  } else if (invalidText || names.some(name => name.length > 100)) {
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
    error = 'Image URL must be a valid http or https URL.';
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
      return res.status(403).render('pages/recipe-error', { message: 'Only the recipe author can edit this recipe.' });
    }
    next();
  };

  function renderForm(req, res, { form = {}, error, field, index } = {}) {
    const isEdit = Boolean(req.recipeId);
    const recipePath = isEdit ? `/recipes/${req.recipeId}` : null;
    return res.render('pages/new-recipe', {
      title: isEdit ? 'Edit recipe' : 'Post a Recipe',
      isEdit, recipePath, error, field, index: index ?? 0,
      selectPhotoAgain: Boolean(error && req.recipePhotoAttempted),
      action: isEdit ? `${recipePath}/edit` : '/recipes/new',
      currentPhoto: recipeImageUrl(req.recipeRecord),
      ingredientLimit: INGREDIENT_LIMIT,
      form: { ...form, ingredientRows: form.ingredientRows?.length ? form.ingredientRows : [{}] },
    });
  }

  const saveRecipe = isEdit => asyncRoute(async (req, res) => {
    const { form, ingredients, error, field, index } = parseRecipeForm(req.body || {});
    if (req.recipePhotoUploadError) {
      return renderForm(req, res.status(400), { form, error: req.recipePhotoUploadError, field: 'recipe_photo' });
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
    const imageUrl = photo ? null : (form.image_url || null);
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

    if (!recipe) return res.status(404).render('pages/recipe-error', { message: 'Recipe not found.' });
    return res.redirect(303, `/recipes/${recipe.recipe_id}${isEdit ? '' : '#rating'}`);
  });

  router.get('/recipes/new', (req, res) => renderForm(req, res));
  router.post('/recipes/new', receiveRecipePhoto, verifyCsrf, saveRecipe(false));
  router.get('/recipes/:recipeId/edit', loadRecipe, requireAuthor, asyncRoute(async (req, res) => {
    const form = Object.fromEntries(recipeFields.filter(field => field !== 'image_url')
      .map(field => [field, req.recipeRecord[field]]));
    const ingredientRows = await getIngredients(db, req.recipeId);
    return renderForm(req, res, { form: { ...form, ingredientRows } });
  }));
  router.post('/recipes/:recipeId/edit', loadRecipe, requireAuthor, receiveRecipePhoto, verifyCsrf, saveRecipe(true));
}

module.exports = { registerRecipeComposeRoutes };
