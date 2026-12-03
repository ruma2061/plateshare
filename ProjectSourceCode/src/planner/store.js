const { createHash } = require('node:crypto');
const { recipeVisibility } = require('../recipes/visibility');
const { monday, offset, validDate } = require('./calendar');

// Keep an occupied slot removable even if the recipe author later restricts access.
const mealSelect = `SELECT m.meal_id, m.meal_date::text AS date, m.slot, m.servings,
    CASE WHEN ${recipeVisibility} THEN r.recipe_id END AS recipe_id,
    CASE WHEN ${recipeVisibility} THEN r.title ELSE 'Unavailable recipe' END AS title
  FROM planned_meals m JOIN recipes r USING (recipe_id)
  LEFT JOIN users u ON u.user_id = r.user_id WHERE m.user_id = $1`;

function mealsBetween(db, owner, start, end) {
  return db.any(`${mealSelect} AND m.meal_date BETWEEN $2 AND $3 ORDER BY m.meal_date, m.slot`,
    [owner, start, end]);
}

const invalid = message => ({ status: 400, message });
const missing = { status: 404, message: 'This meal or recipe is unavailable.' };

async function applyChange(db, owner, form) {
  return db.tx(async tx => {
    // Serialize this user's writes, including inserts into currently empty slots.
    await tx.one('SELECT user_id FROM users WHERE user_id = $1 FOR UPDATE', [owner]);
    let start = form.date;
    let end = start;
    let incoming;
    if (form.action === 'copy-week') {
      const source = monday(form.source);
      start = monday(form.date);
      end = offset(start, 6);
      if (start === source) return invalid('Choose two different weeks.');
      const sourceEnd = offset(source, 6);
      const meals = await mealsBetween(tx, owner, source, validDate(sourceEnd) ? sourceEnd : '9999-12-31');
      if (!meals.length) return invalid('The source week has no meals to copy.');
      if (meals.some(meal => !meal.recipe_id)) return missing;
      incoming = meals.map(meal => ({ ...meal, date: offset(start, (new Date(meal.date).getUTCDay() + 6) % 7) }));
      if (incoming.some(meal => !validDate(meal.date))) return invalid('Choose an earlier destination week.');
      if (!validDate(end)) end = '9999-12-31';
    } else if (form.action === 'schedule') {
      const recipe = await tx.oneOrNone(`SELECT r.recipe_id, r.title FROM recipes r
        LEFT JOIN users u ON r.user_id = u.user_id WHERE r.recipe_id = $2 AND ${recipeVisibility}`,
      [owner, form.recipe]);
      if (!recipe) return missing;
      incoming = [{ ...recipe, servings: form.servings, date: start, slot: form.slot }];
    } else {
      const meal = await tx.oneOrNone(`${mealSelect} AND m.meal_id = $2`, [owner, form.meal]);
      if (!meal) return missing;
      if (form.action === 'remove') {
        await tx.none('DELETE FROM planned_meals WHERE user_id = $1 AND meal_id = $2', [owner, meal.meal_id]);
        return { date: meal.date };
      }
      if (!meal.recipe_id) return missing;
      if (form.action === 'edit-servings') {
        await tx.none('UPDATE planned_meals SET servings = $3 WHERE user_id = $1 AND meal_id = $2',
          [owner, meal.meal_id, form.servings]);
        return { date: meal.date };
      }
      if (meal.date === start && meal.slot === form.slot) return invalid('Choose a different day or meal slot.');
      incoming = [{ ...meal, date: start, slot: form.slot }];
    }

    const existing = await mealsBetween(tx, owner, start, end);
    const collisions = [];
    for (const meal of incoming) {
      const occupied = existing.find(row => row.date === meal.date && row.slot === meal.slot);
      if (occupied) collisions.push({ occupied, meal });
    }
    if (collisions.length) {
      // Bind the review to both plans. A concurrent edit requires a fresh review.
      const confirmation = createHash('sha256').update(JSON.stringify([owner, form.action, incoming, collisions])).digest('hex');
      if (confirmation !== form.confirmation) return { collisions, confirmation };
    }

    for (const { occupied } of collisions) {
      await tx.none('DELETE FROM planned_meals WHERE user_id = $1 AND meal_id = $2', [owner, occupied.meal_id]);
    }
    for (const meal of incoming) {
      if (form.action === 'move') {
        await tx.none('UPDATE planned_meals SET meal_date = $3, slot = $4 WHERE user_id = $1 AND meal_id = $2',
          [owner, meal.meal_id, meal.date, meal.slot]);
      } else {
        await tx.none(`INSERT INTO planned_meals (user_id, recipe_id, meal_date, slot, servings)
          VALUES ($1, $2, $3, $4, $5)`, [owner, meal.recipe_id, meal.date, meal.slot, meal.servings]);
      }
    }
    return { date: start };
  });
}

module.exports = { mealsBetween, applyChange };
