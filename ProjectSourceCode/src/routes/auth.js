const express = require('express');
const bcrypt = require('bcryptjs');
const auth = require('../middleware/auth');
const { createCsrfToken, verifyCsrf } = require('../middleware/csrf');
const { createAuthRateLimiter } = require('../middleware/security');
const { asyncRoute, renderError } = require('../lib/http');
const validateRegistration = require('../validateRegistration');

// Precomputed valid bcrypt cost-10 hash for constant-time missing-user comparisons.
const DUMMY_BCRYPT_HASH = '$2a$10$bJeXykutWAPLQzHdiqIhxOd8EkUg/95/gtPShq6exL8hGzwlsb9SC';

function createAuthRouter(db, { sessionCookie, authRateLimiter = createAuthRateLimiter() } = {}) {
  const router = express.Router();

  router.get('/', (req, res) => {
    if (req.session?.user) return res.redirect('/profile');
    return res.redirect('/login');
  });

  router.get('/welcome', (req, res) => {
    res.json({
      status: 'success',
      message: 'Welcome!',
    });
  });

  router.get('/register', (req, res) => {
    if (req.session?.user) return res.redirect('/profile');
    return res.render('pages/register', { title: 'Sign Up' });
  });

  router.post('/register', authRateLimiter, asyncRoute(async (req, res) => {
    const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';

    const validationError = validateRegistration({ username, password });
    if (validationError) {
      return res.status(400).render('pages/register', {
        title: 'Sign Up',
        message: validationError,
        error: true,
        username,
      });
    }

    try {
      const hash = await bcrypt.hash(password, 10);
      await db.none(
        'INSERT INTO users (username, password_hash, onboarding_completed) VALUES ($1, $2, FALSE);',
        [username, hash]
      );
      return res.redirect('/login');
    } catch (error) {
      if (error.code === '23505') {
        return res.status(409).render('pages/register', {
          title: 'Sign Up',
          message: 'Username already exists.',
          error: true,
          username,
        });
      }
      console.error('Registration error:', error.code || error.message);
      return res.status(500).render('pages/register', {
        title: 'Sign Up',
        message: 'Registration failed, try again.',
        error: true,
        username,
      });
    }
  }));

  router.get('/login', (req, res) => {
    if (req.session?.user) return res.redirect('/profile');
    return res.render('pages/login', { title: 'Log In' });
  });

  router.post('/login', authRateLimiter, asyncRoute(async (req, res) => {
    const username = typeof req.body?.username === 'string' ? req.body.username.trim() : '';
    const password = req.body?.password;
    const invalidLogin = {
      title: 'Log In',
      username,
      message: 'Incorrect username or password.',
      error: true,
    };

    if (typeof password !== 'string' || !password || Buffer.byteLength(password, 'utf8') > 72) {
      return res.status(401).render('pages/login', invalidLogin);
    }

    try {
      const user = username
        ? await db.oneOrNone('SELECT user_id, username, password_hash FROM users WHERE username = $1', [username])
        : null;

      // Always verify against a valid cost-10 hash so missing users cannot be enumerated by timing.
      const match = await bcrypt.compare(password, user?.password_hash || DUMMY_BCRYPT_HASH);
      if (!user || !match) {
        return res.status(401).render('pages/login', invalidLogin);
      }

      if (!req.session) {
        return res.status(500).render('pages/login', {
          title: 'Log In',
          username,
          message: 'An error occurred while logging in.',
          error: true,
        });
      }

      // Replace the old session before granting access to the authenticated user.
      return req.session.regenerate(regenErr => {
        if (regenErr) {
          return res.status(500).render('pages/login', {
            title: 'Log In',
            username,
            message: 'An error occurred while logging in.',
            error: true,
          });
        }
        req.session.user = {
          user_id: user.user_id,
          username: user.username,
        };
        req.session.recipeCsrfToken = createCsrfToken();
        return req.session.save(saveErr => {
          if (saveErr) {
            return res.status(500).render('pages/login', {
              title: 'Log In',
              username,
              message: 'An error occurred while logging in.',
              error: true,
            });
          }
          return res.redirect('/profile');
        });
      });
    } catch (error) {
      console.error('Login error:', error.code || error.message);
      return res.status(500).render('pages/login', {
        title: 'Log In',
        username,
        message: 'An error occurred while logging in.',
        error: true,
      });
    }
  }));

  router.post('/logout', auth, verifyCsrf, (req, res) => {
    if (!req.session) {
      return res.redirect(303, '/login');
    }
    return req.session.destroy(err => {
      if (err) {
        return renderError(req, res, {
          status: 500,
          title: 'Logout failed',
          message: 'Unable to log out right now. Please try again.',
        });
      }
      res.clearCookie('connect.sid', sessionCookie);
      return res.redirect(303, '/login');
    });
  });

  return router;
}

module.exports = { createAuthRouter, DUMMY_BCRYPT_HASH };
