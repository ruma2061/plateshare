// Older catalog recipes keep the complete ingredient line in notes.
const amount = /^(?:(\d+)\s+)?(\d+)\/(\d+)(?=\s|$)|^(\d+(?:\.\d+)?)(?=\s|$)/;
const unitGroups = [
  ['cup', 'cups', 'c'], ['tablespoon', 'tablespoons', 'tbsp', 'tbs'], ['teaspoon', 'teaspoons', 'tsp'],
  ['pound', 'pounds', 'lb', 'lbs'], ['ounce', 'ounces', 'oz'], ['gram', 'grams', 'g'],
  ['kilogram', 'kilograms', 'kg'], ['milliliter', 'ml'], ['liter', 'liters', 'l'],
  ['can', 'cans'], ['bunch', 'bunches'], ['package', 'packages'], ['head', 'heads'],
  ['clove', 'cloves'], ['slice', 'slices'], ['stick', 'sticks'], ['large'], ['medium'], ['small'],
];
const units = new Map(unitGroups.flatMap(group => group.map(word => [word, group[0]])));

function cartMeasure(ingredient) {
  const original = { quantity: ingredient.quantity, unit: ingredient.unit || '', note: ingredient.notes };
  if (ingredient.quantity != null || ingredient.unit || !ingredient.notes) return original;
  const line = ingredient.notes.trim();
  const match = line.match(amount);
  if (!match) return original;
  const quantity = match[4] ? Number(match[4]) : Number(match[1] || 0) + Number(match[2]) / Number(match[3]);
  const rest = line.slice(match[0].length).trim().toLowerCase();
  const firstWord = rest.match(/^([a-z]+)\.?(?=\s|,|$)/)?.[1];
  const unit = units.get(firstWord);
  if (!unit && !rest.startsWith(ingredient.name.trim().toLowerCase())) return original;
  if (!Number.isFinite(quantity) || quantity <= 0) return original;
  return { quantity, unit: unit || '', note: null };
}

module.exports = { cartMeasure };
