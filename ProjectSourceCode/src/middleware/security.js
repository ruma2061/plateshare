const { renderError } = require('../lib/http');

const CSP_HEADER = [
  "default-src 'self'",
  "img-src 'self' https: data: blob:",
  "style-src 'self' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "script-src 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

function securityHeaders(req, res, next) {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    'Content-Security-Policy': CSP_HEADER,
  });
  next();
}

function createAuthRateLimiter({
  windowMs = 15 * 60 * 1000,
  max = 20,
  enabled = process.env.NODE_ENV !== 'test',
  keyGenerator = req => req.ip || req.socket?.remoteAddress || 'unknown',
  message = 'Too many attempts. Please wait a moment and try again.',
  // Optional custom response, e.g. to re-render the current page instead of the error page.
  onLimit,
} = {}) {
  const hits = new Map();

  return function authRateLimiter(req, res, next) {
    if (!enabled) return next();

    const now = Date.now();
    if (hits.size > 5000) {
      for (const [entryKey, entry] of hits) {
        if (now >= entry.resetAt) hits.delete(entryKey);
      }
    }

    const key = String(keyGenerator(req));
    let entry = hits.get(key);
    if (!entry || now >= entry.resetAt) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(key, entry);
    }

    entry.count += 1;
    if (entry.count > max) {
      const retryAfterSeconds = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      res.set('Retry-After', String(retryAfterSeconds));
      if (typeof onLimit === 'function') return onLimit(req, res, { retryAfterSeconds });
      return renderError(req, res, {
        status: 429,
        title: 'Too Many Requests',
        message,
      });
    }

    return next();
  };
}

module.exports = { securityHeaders, createAuthRateLimiter, CSP_HEADER };
