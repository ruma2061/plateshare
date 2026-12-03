// The feature tour: a few short cards that explain PlateShare's features once, so the pages
// themselves don't need paragraphs of help text. Runs after the setup steps, never instead.
const express = require('express');
const auth = require('../middleware/auth');
const { verifyCsrf } = require('../middleware/csrf');
const { asyncRoute, renderError } = require('../lib/http');

const CARDS = [
  {
    icon: '🧭', title: 'Your feed, picked for you',
    text: 'Discover learns from what you rate, save, and cook, and it’s different every visit.',
  },
  {
    icon: '✅', title: 'Log what you cook',
    text: 'Tap “I made this today” on any recipe you make. Cook on back-to-back days to build a streak and earn badges.',
  },
  {
    icon: '🔪', title: 'Climb the kitchen',
    text: 'Every new recipe you cook earns points: beginner 2, intermediate 5, advanced 10. Rise from Dishwasher to Executive Chef.',
    fine: 'Your own recipes don’t count, only 3 new recipes a day earn points, and Sous Chef and up need some advanced recipes.',
  },
  {
    icon: '🗳️', title: 'Cooks decide how hard it is',
    text: 'After you make someone’s recipe, vote on how hard it was. Once 3 cooks vote, that sets its level.',
  },
  {
    icon: '🛒', title: 'Swaps and planning',
    text: 'Missing an ingredient? See what other cooks swap in. Plan your week and turn it into a shopping list.',
  },
];
const STEP_PATTERN = /^[1-9]$/;

function createTourRouter(db) {
  const router = express.Router();

  // First visit to Discover after setup goes to the tour, once.
  router.get('/discover', asyncRoute(async (req, res, next) => {
    const userId = req.session?.user?.user_id;
    if (!userId) return next();
    const user = await db.oneOrNone('SELECT tour_seen, onboarding_completed FROM users WHERE user_id = $1', [userId]);
    if (user && user.onboarding_completed && !user.tour_seen) return res.redirect('/tour');
    return next();
  }));

  router.get('/tour', auth, (req, res) => {
    const { step = '1' } = req.query;
    if (typeof step !== 'string' || !STEP_PATTERN.test(step) || Number(step) > CARDS.length) {
      return renderError(req, res, { status: 400, title: 'Tour step not found', message: 'That tour step doesn’t exist.' });
    }
    const number = Number(step);
    return res.render('pages/tour', {
      title: 'Welcome to PlateShare',
      card: CARDS[number - 1],
      step: number,
      total: CARDS.length,
      dots: CARDS.map((_, i) => ({ current: i + 1 === number, done: i + 1 < number })),
      backUrl: number > 1 ? `/tour?step=${number - 1}` : null,
      nextUrl: number < CARDS.length ? `/tour?step=${number + 1}` : null,
    });
  });

  // Skip and finish both land here.
  router.post('/tour/done', auth, verifyCsrf, asyncRoute(async (req, res) => {
    await db.none('UPDATE users SET tour_seen = TRUE WHERE user_id = $1', [req.session.user.user_id]);
    return res.redirect(303, '/discover');
  }));

  return router;
}

module.exports = { CARDS, createTourRouter };
