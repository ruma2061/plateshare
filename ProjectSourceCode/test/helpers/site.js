const { createApp } = require('../../src/app');
const { createCsrfToken } = require('../../src/middleware/csrf');

async function createSite(db, appOptions = {}) {
  const app = createApp(db, {
    sessionSecret: 'test-only-session-secret',
    ...appOptions,
    setupRoutes(appInstance) {
      // Test-only login sets the same session shape as the production login route.
      appInstance.post('/test-login/:id', async (req, res, next) => {
        try {
          req.session.user = await db.one('SELECT user_id, username FROM users WHERE user_id = $1', [Number(req.params.id)]);
          req.session.recipeCsrfToken = createCsrfToken();
          res.sendStatus(204);
        } catch (error) {
          next(error);
        }
      });
    },
  });
  const server = await new Promise(resolve => {
    const listener = app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    server, base,
    async client(userId) {
      let cookie = '';
      if (userId) {
        const response = await fetch(`${base}/test-login/${userId}`, { method: 'POST' });
        cookie = response.headers.get('set-cookie').split(';')[0];
      }
      const request = (url, body, headers = {}) => fetch(`${base}${url}`, {
        method: body === undefined ? 'GET' : 'POST', redirect: 'manual',
        headers: { cookie, ...(body === undefined || body instanceof FormData ? {} : { 'Content-Type': 'application/x-www-form-urlencoded' }), ...headers },
        body: body === undefined || body instanceof FormData ? body : new URLSearchParams(body),
      });
      let token;
      if (userId) {
        const html = await (await request('/recipes/1')).text();
        token = html.match(/name="_csrf" value="([a-f0-9]+)"/)?.[1];
      }
      return { request, token };
    },
    async close() {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    },
  };
}

module.exports = { createSite };
