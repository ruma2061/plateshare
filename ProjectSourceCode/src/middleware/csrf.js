const { randomBytes, timingSafeEqual } = require('node:crypto');
const { renderError } = require('../lib/http');

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const createCsrfToken = () => randomBytes(32).toString('hex');

function isValidCsrfToken(submitted, expected) {
  return typeof submitted === 'string'
    && typeof expected === 'string'
    && expected.length > 0
    && Buffer.byteLength(submitted) === Buffer.byteLength(expected)
    && timingSafeEqual(Buffer.from(submitted), Buffer.from(expected));
}

function prepareCsrf(req, res, next) {
  if (req.session?.user) {
    if (!req.session.recipeCsrfToken) req.session.recipeCsrfToken = createCsrfToken();
    res.locals.csrfToken = req.session.recipeCsrfToken;
  }
  next();
}

function verifyCsrf(req, res, next) {
  const submitted = req.body?._csrf ?? req.get('x-csrf-token');
  const expected = req.session?.recipeCsrfToken;
  if (!isValidCsrfToken(submitted, expected)) {
    return renderError(req, res, {
      status: 403,
      title: 'Session Expired',
      message: 'This form expired. Reload the page and try again.',
    });
  }
  return next();
}

function checkSameOrigin(req, res, next) {
  if (!UNSAFE_METHODS.has(req.method)) return next();

  const secFetchSite = req.get('sec-fetch-site');
  if (typeof secFetchSite === 'string' && secFetchSite.trim().toLowerCase() === 'cross-site') {
    return renderError(req, res, {
      status: 403,
      title: 'Forbidden',
      message: 'Cross-origin requests are not allowed.',
    });
  }

  const origin = req.get('origin');
  if (origin !== undefined) {
    if (origin === 'null') {
      return renderError(req, res, {
        status: 403,
        title: 'Forbidden',
        message: 'Cross-origin requests are not allowed.',
      });
    }
    const host = req.get('host');
    if (!host) {
      return renderError(req, res, {
        status: 403,
        title: 'Forbidden',
        message: 'Cross-origin requests are not allowed.',
      });
    }
    try {
      const originUrl = new URL(origin);
      const expectedOrigin = new URL(`${req.protocol}://${host}`).origin;
      if (originUrl.origin !== expectedOrigin) {
        return renderError(req, res, {
          status: 403,
          title: 'Forbidden',
          message: 'Cross-origin requests are not allowed.',
        });
      }
    } catch {
      return renderError(req, res, {
        status: 403,
        title: 'Forbidden',
        message: 'Cross-origin requests are not allowed.',
      });
    }
  }

  return next();
}

module.exports = { createCsrfToken, isValidCsrfToken, prepareCsrf, verifyCsrf, checkSameOrigin };
