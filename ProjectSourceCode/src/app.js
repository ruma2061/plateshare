const express = require('express');
const handlebars = require('express-handlebars');
const path = require('node:path');
const session = require('express-session');
const { securityHeaders } = require('./middleware/security');
const { prepareCsrf, checkSameOrigin } = require('./middleware/csrf');
const { privateNoStore, renderError } = require('./lib/http');
const { sessionLifetime } = require('./sessions');
const { createAuthRouter } = require('./routes/auth');
const { createPlannerRouter } = require('./planner/router');
const { createRecipeRouter } = require('./recipes/router');
const { createCartRouter } = require('./recipes/cartRoutes');
const { createOnboardingRouter } = require('./onboarding/router');
const { createTourRouter } = require('./tour/router');
const { createProfileRouter, createCookDirectoryHandler } = require('./profiles/router');
const { createNotificationRouter } = require('./notifications/router');
const { unreadCount } = require('./notifications/notify');

function createApp(db, {
  sessionSecret = process.env.SESSION_SECRET,
  sessionStore,
  secureCookies = false,
  trustProxy = false,
  // Fridge scan: tests inject a stub scanner and turn the per-user cooldown off (0).
  detectIngredients,
  scanCooldownMs,
  instacart,
  // YouTube import: tests inject a fake Gemini reader so they never touch the network.
  readVideoRecipe,
  setupRoutes,
} = {}) {
  const app = express();
  const sessionCookie = { httpOnly: true, sameSite: 'lax', secure: secureCookies };

  app.disable('x-powered-by');
  app.set('trust proxy', trustProxy);
  app.use(securityHeaders);

  const hbs = handlebars.create({
    extname: 'hbs',
    helpers: {
      recipeCount: count => `${count} ${count === 1 ? 'recipe' : 'recipes'}`,
      eq: (a, b) => a === b,
      gt: (a, b) => a > b,
    },
    layoutsDir: path.join(__dirname, 'views', 'layouts'),
    partialsDir: path.join(__dirname, 'views', 'partials'),
  });

  app.engine('hbs', hbs.engine);
  app.set('view engine', 'hbs');
  app.set('views', path.join(__dirname, 'views'));

  app.use('/resources', express.static(path.join(__dirname, 'resources')));
  app.use('/vendor/bootstrap', express.static(path.join(__dirname, '../node_modules/bootstrap/dist')));

  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));

  app.use(
    session({
      secret: sessionSecret,
      store: sessionStore,
      cookie: { ...sessionCookie, maxAge: sessionLifetime },
      saveUninitialized: false,
      resave: false,
    })
  );

  app.use((req, res, next) => {
    res.locals.user = req.session?.user;
    res.locals.notificationsActive = req.path === '/notifications';
    res.locals.recipeStyles = true;
    res.locals.plannerActive = req.path === '/planner' || req.path === '/planner/';
    res.locals.profileActive = req.path === '/settings/profile' || req.path.startsWith('/profile') || req.path.startsWith('/follow');
    next();
  });

  // Unread count for the bell in the header. Only page requests from signed-in people need it.
  app.use(async (req, res, next) => {
    if (req.session?.user && req.method === 'GET') {
      res.locals.unreadNotifications = await unreadCount(db, req.session.user.user_id);
    }
    next();
  });

  app.use(privateNoStore);
  app.use(prepareCsrf);
  app.use(checkSameOrigin);

  app.use(createAuthRouter(db, { sessionCookie }));
  // Before the recipe routes so the first Discover visit can show the tour.
  app.use(createTourRouter(db));
  app.use(createRecipeRouter(db, {
    renderCookDirectory: createCookDirectoryHandler(db),
    detectIngredients,
    scanCooldownMs,
    readVideoRecipe,
  }));
  app.use('/cart', createCartRouter(db, { instacart }));
  app.use('/planner', createPlannerRouter(db));
  app.use(createOnboardingRouter(db));
  app.use(createProfileRouter(db));
  app.use(createNotificationRouter(db));

  if (typeof setupRoutes === 'function') {
    setupRoutes(app);
  }

  app.use((req, res) => renderError(req, res, {
    status: 404,
    title: 'Page not found',
    message: 'The page you requested could not be found.',
  }));

  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err instanceof SyntaxError && err.status === 400) {
      return renderError(req, res, {
        status: 400,
        title: 'Invalid request',
        message: 'Malformed request body.',
      });
    }
    console.error('Unhandled request error:', err?.code || err?.message || 'Unknown error');
    return renderError(req, res, {
      status: 500,
      title: 'Server error',
      message: 'Something went wrong. Please try again.',
    });
  });

  return app;
}

module.exports = { createApp };
