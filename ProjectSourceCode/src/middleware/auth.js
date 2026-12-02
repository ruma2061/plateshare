const { wantsJson } = require('../lib/http');

module.exports = function auth(req, res, next) {
  if (!req.session?.user) {
    if (wantsJson(req)) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    return res.redirect('/login');
  }
  return next();
};
