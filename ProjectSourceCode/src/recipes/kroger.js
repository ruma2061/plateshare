const { randomBytes, createHash } = require('node:crypto');
const { asyncRoute } = require('../lib/http');
const { getCart } = require('./shopping');
const { lineItems } = require('./instacart');

const api = 'https://api.kroger.com/v1';
const path = '/checkout/kroger';
const cartUrl = 'https://www.kroger.com/cart';

function registerKroger(router, db, problem, {
  clientId = process.env.KROGER_CLIENT_ID, secret = process.env.KROGER_CLIENT_SECRET,
  redirectUri = process.env.KROGER_REDIRECT_URI, fetchImpl = fetch,
} = {}) {
  async function request(endpoint, options) {
    const response = await fetchImpl(api + endpoint, { redirect: 'error', signal: AbortSignal.timeout(10000), ...options });
    if (!response.ok) throw new Error('Kroger request failed');
    return response;
  }

  async function token(fields) {
    const response = await request('/connect/oauth2/token', {
      method: 'POST', headers: { Authorization: 'Basic ' + Buffer.from(clientId + ':' + secret).toString('base64') },
      body: new URLSearchParams(fields),
    });
    const data = await response.json();
    if (!data.access_token) throw new Error('Missing Kroger token');
    return data.access_token;
  }

  const lines = async req => lineItems(await getCart(db, req.session.user.user_id));
  const hash = items => createHash('sha256').update(JSON.stringify(items)).digest('hex');
  const fresh = draft => draft && draft.expires > Date.now();
  const stale = (req, res) => problem(req, res, 'Your cart changed or the review expired. Open Kroger checkout again.', 409);

  router.post(path, asyncRoute(async (req, res) => {
    const items = await lines(req);
    if (!items.length) return res.redirect(303, '/cart');
    if (!clientId || !secret || !redirectUri) return problem(req, res, 'Kroger checkout has not been configured.', 503);
    const state = randomBytes(32).toString('hex');
    req.session.krogerOrder = { state, fingerprint: hash(items), expires: Date.now() + 900000 };
    return res.redirect(303, api + '/connect/oauth2/authorize?' + new URLSearchParams({
      client_id: clientId, redirect_uri: redirectUri, response_type: 'code',
      scope: 'profile.compact product.compact cart.basic:write', state,
    }));
  }));

  router.get(path + '/callback', asyncRoute(async (req, res) => {
    res.set({ 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' });
    const order = req.session.krogerOrder;
    if (!fresh(order) || order.state !== req.query.state) return stale(req, res);
    delete req.session.krogerOrder;
    if (req.query.error || !req.query.code || typeof req.query.code !== 'string') {
      return problem(req, res, 'Kroger authorization was canceled or declined.');
    }
    const items = await lines(req);
    if (order.fingerprint !== hash(items)) return stale(req, res);
    let headers;
    try {
      const access = await token({ grant_type: 'authorization_code', code: req.query.code, redirect_uri: redirectUri });
      headers = { Authorization: 'Bearer ' + access };
      const profile = await (await request('/identity/profile', { headers })).json();
      if (!profile.data?.id) throw new Error('Missing shopper identity');
    } catch {
      return problem(req, res, 'Kroger could not verify your sign-in. Return to your cart and try again.', 503);
    }

    const quantities = new Map();
    const missing = [];
    try {
      for (const item of items) {
        const query = new URLSearchParams({ 'filter.term': item.name, 'filter.limit': '5' });
        const response = await request('/products?' + query, { headers });
        const { data } = await response.json();
        const product = data.find(p => /^\d{8,14}$/.test(p.upc));
        if (!product) {
          missing.push(item.name);
          continue;
        }
        const measure = item.line_item_measurements?.[0];
        const count = measure?.unit === 'each' ? Math.ceil(measure.quantity) : 1;
        quantities.set(product.upc, (quantities.get(product.upc) || 0) + Math.max(1, count));
      }
    } catch {
      return problem(req, res, 'Kroger product search is unavailable. Your cart is saved.', 503);
    }
    if (missing.length) {
      return problem(req, res, 'Kroger could not match these ingredients: ' + missing.join(', ') +
        '. Edit your PlateShare cart and try again.', 422);
    }
    if (order.fingerprint !== hash(await lines(req))) return stale(req, res);
    try {
      await request('/cart/add', { method: 'PUT', headers: { ...headers, 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: Array.from(quantities, ([upc, quantity]) => ({ upc, quantity })) }) });
    } catch {
      return problem(req, res, 'Kroger could not confirm the transfer. Check your Kroger cart before trying again.', 503);
    }
    return res.redirect(303, cartUrl);
  }));
}

module.exports = { registerKroger };
