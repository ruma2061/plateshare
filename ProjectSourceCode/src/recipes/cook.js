const { getIngredients } = require('./ingredients');
const { loadCookPanel } = require('./streaks');

const amount = new Intl.NumberFormat('en-US', { useGrouping: false, maximumFractionDigits: 5 });

function buildServingPresets(baseServings, currentServings, maxServings, recipeId, checked) {
  if (!baseServings) return [];
  const candidates = [
    ...(baseServings >= 2 ? [{ label: '½×', count: Math.max(1, Math.round(baseServings / 2)) }] : []),
    { label: '1×', count: baseServings },
    { label: '2×', count: Math.min(maxServings, baseServings * 2) },
    { label: '3×', count: Math.min(maxServings, baseServings * 3) },
  ];
  const seen = new Set();
  const checkedList = [...checked];
  return candidates.filter(item => {
    if (seen.has(item.count)) return false;
    seen.add(item.count);
    return true;
  }).map(item => {
    const params = new URLSearchParams({ servings: String(item.count) });
    checkedList.forEach(id => params.append('checked', id));
    return {
      label: item.label,
      count: item.count,
      active: item.count === currentServings,
      url: `/recipes/${recipeId}/cook?${params}#cook-ingredients`,
    };
  });
}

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
    servingsLabel: servings ? `${servings} ${servings === 1 ? 'serving' : 'servings'}` : null,
    servingPresets: buildServingPresets(baseServings, servings, maxServings, req.recipeId, checked),
    servingError: invalidServings ? `Enter a serving count from 1 to ${maxServings}.` : null,
    cookPanel: await loadCookPanel(db, req.session.user.user_id, req.recipeId, req.query, req.recipeRecord),
    cookPanelFrom: 'cook',
  });
}

module.exports = { renderCookMode };
