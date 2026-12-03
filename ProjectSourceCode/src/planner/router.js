const express = require('express');
const auth = require('../middleware/auth');
const { verifyCsrf } = require('../middleware/csrf');
const { asyncRoute, parsePositiveInt32, renderError } = require('../lib/http');
const { period, validDate, slots } = require('./calendar');
const { mealsBetween, applyChange } = require('./store');

function parseForm(body) {
  const { action, date, source, slot, confirmation } = body;
  const meal = parsePositiveInt32(body.meal);
  const servings = parsePositiveInt32(body.servings);
  if (action === 'edit-servings') return meal && servings && { action, meal, servings };
  if (action === 'remove') return meal && { action, meal };
  if (!validDate(date)) return null;
  if (action === 'copy-week') return validDate(source) && { action, date, source, confirmation };
  if (!slots.includes(slot)) return null;
  if (action === 'move' || action === 'duplicate') return meal && { action, meal, date, slot, confirmation };
  const recipe = parsePositiveInt32(body.recipe);
  return action === 'schedule' && recipe && servings && { action, recipe, date, slot, servings, confirmation };
}

function createPlannerRouter(db) {
  const router = express.Router();
  const views = ['day', 'week', 'month'];
  router.use(auth);
  router.get('/', asyncRoute(async (req, res) => {
    // Keep bookmarked numeric views usable with the new calendar.
    const requested = req.query.view;
    const view = ['7', '14'].includes(requested) ? 'week' : requested ?? 'week';
    const date = req.query.date ?? new Date().toLocaleDateString('en-CA');
    if (!views.includes(view) || !validDate(date)) {
      return renderError(req, res, { status: 400, message: 'Choose a valid date and calendar view.' });
    }
    const range = period(date, view);
    const meals = await mealsBetween(db, req.session.user.user_id, range.start, range.end);
    const days = range.days.map(day => {
      const scheduled = meals.filter(meal => meal.date === day.date);
      const daySlots = scheduled.length
        ? slots.map(slot => ({ slot, meal: scheduled.find(meal => meal.slot === slot) }))
        : [];
      return { ...day, slots: daySlots };
    });
    res.render('pages/planner', {
      title: 'Meal planner', ...range, days, date, view, empty: !meals.length,
      views, slotNames: slots,
    });
  }));
  router.post('/', verifyCsrf, asyncRoute(async (req, res) => {
    const form = parseForm(req.body);
    if (!form) return renderError(req, res, { status: 400, message: 'Check the meal, date, slot, and serving count.' });
    const result = await applyChange(db, req.session.user.user_id, form);
    if (result.status) return renderError(req, res, { status: result.status, message: result.message });
    const view = views.includes(req.body.view) ? req.body.view : null;
    if (result.collisions) {
      const { confirmation, ...fields } = form;
      return res.status(409).render('pages/planner-confirm', {
        title: 'Review meal replacements', ...result, fields, date: form.date, view,
      });
    }
    const params = new URLSearchParams({ date: result.date });
    if (view) params.set('view', view);
    return res.redirect(303, `/planner?${params}`);
  }));
  return router;
}

module.exports = { createPlannerRouter };
