const { getIngredients } = require('./ingredients');

const amount = new Intl.NumberFormat('en-US', { useGrouping: false, maximumFractionDigits: 5 });

async function renderCookMode(db, req, res) {
  const baseServings = req.recipe.servings;
  const maxServings = Math.max(1000, baseServings || 0);
  const input = req.query.servings;
  const invalidServings = baseServings && input !== undefined &&
    (typeof input !== 'string' || !/^\d+$/.test(input) || Number(input) < 1 || Number(input) > maxServings);
  const servings = baseServings && input !== undefined && !invalidServings ? Number(input) : baseServings;
  const scale = baseServings ? servings / baseServings : 1;
  const checked = new Set([req.query.checked].flat().filter(value => typeof value === 'string'));
  const ingredients = (await getIngredients(db, req.recipeId)).map(ingredient => ({
    ...ingredient,
    quantity: ingredient.quantity !== null && Number.isFinite(Number(ingredient.quantity))
      ? amount.format(Number(ingredient.quantity) * scale)
      : ingredient.quantity,
    checked: checked.has(String(ingredient.ingredient_id)),
  }));

  return res.status(invalidServings ? 400 : 200).render('pages/cook-recipe', {
    title: `Cook ${req.recipe.title}`,
    recipe: req.recipe,
    ingredients,
    baseServings, servings, maxServings,
    servingError: invalidServings ? `Enter a serving count from 1 to ${maxServings}.` : null,
  });
}

module.exports = { renderCookMode };
