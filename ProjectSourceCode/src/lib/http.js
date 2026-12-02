const POSITIVE_INT32_MAX = 2147483647;

function parsePositiveInt32(value) {
  if (typeof value === 'number') {
    return Number.isInteger(value) && value >= 1 && value <= POSITIVE_INT32_MAX ? value : null;
  }
  if (typeof value !== 'string' || !/^[1-9]\d{0,9}$/.test(value)) {
    return null;
  }
  const parsed = Number(value);
  return parsed <= POSITIVE_INT32_MAX ? parsed : null;
}

const asyncRoute = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function wantsJson(req) {
  return typeof req.accepts === 'function' && req.accepts(['html', 'json']) === 'json';
}

function renderError(req, res, { status = 500, title = 'Error', message = 'Something went wrong.' } = {}) {
  if (wantsJson(req)) {
    return res.status(status).json({ error: message });
  }
  return res.status(status).render('pages/recipe-error', { title, message });
}

function privateNoStore(req, res, next) {
  if (req.session?.user) {
    res.set('Cache-Control', 'private, no-store');
  }
  next();
}

module.exports = {
  POSITIVE_INT32_MAX,
  parsePositiveInt32,
  asyncRoute,
  wantsJson,
  renderError,
  privateNoStore,
};
