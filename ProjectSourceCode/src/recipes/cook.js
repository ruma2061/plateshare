const { getIngredients } = require('./ingredients');
const { randomUUID } = require('node:crypto');

const amount = new Intl.NumberFormat('en-US', { useGrouping: false, maximumFractionDigits: 5 });

function servingSelection(baseServings, input) {
  const maxServings = Math.max(1000, baseServings);
  const invalidServings = Boolean(baseServings && input !== undefined &&
    (typeof input !== 'string' || !/^\d+$/.test(input) || Number(input) < 1 || Number(input) > maxServings));
  const servings = baseServings && input !== undefined && !invalidServings ? Number(input) : baseServings;
  const scale = baseServings ? servings / baseServings : 1;
  return { servings, scale, maxServings, invalidServings };
}

async function cookIngredients(db, recipeId, scale) {
  return (await getIngredients(db, recipeId)).map(ingredient => ({
    ...ingredient,
    quantity: ingredient.quantity !== null && Number.isFinite(Number(ingredient.quantity))
      ? amount.format(Number(ingredient.quantity) * scale)
      : ingredient.quantity,
  }));
}

async function renderCookMode(db, req, res) {
  const baseServings = req.recipe.servings;
  const { servings, scale, maxServings, invalidServings } = servingSelection(baseServings, req.query.servings);
  const checked = new Set([req.query.checked].flat().filter(value => typeof value === 'string'));
  const ingredients = (await cookIngredients(db, req.recipeId, scale)).map(ingredient => ({
    ...ingredient, checked: checked.has(String(ingredient.ingredient_id)),
  }));

  return res.status(invalidServings ? 400 : 200).render('pages/cook-recipe', {
    title: `Cook ${req.recipe.title}`,
    recipe: req.recipe,
    ingredients,
    baseServings, servings, maxServings,
    servingError: invalidServings ? `Enter a serving count from 1 to ${maxServings}.` : null,
    shoppingRequestId: !invalidServings && ingredients.length ? randomUUID() : null,
  });
}

module.exports = { renderCookMode, servingSelection, cookIngredients };
