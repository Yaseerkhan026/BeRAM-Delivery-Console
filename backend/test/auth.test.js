const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');
const { createApp } = require('../src/server');
const { pool } = require('../src/config/database');
const { validateAuthConfig, allowedOrigins } = require('../src/config/auth');
const { createAuthenticate, authorizeRoles } = require('../src/middleware/auth');
const { createAuthFixture } = require('./authFixtures');
const env = require('../src/config/env');

async function listen(app) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  const base = `http://127.0.0.1:${server.address().port}`;
  return { server, async request(route, { body, token, raw, headers = {} } = {}) {
    const response = await fetch(base + route, { method: body !== undefined || raw !== undefined ? 'POST' : 'GET',
      headers: { ...(body !== undefined || raw !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers }, body: raw ?? (body !== undefined ? JSON.stringify(body) : undefined) });
    const data = await response.json();
    assert.ok(!JSON.stringify(data).includes('password_hash'), 'Response must never include password hashes');
    assert.ok(!/\$2[aby]\$\d{2}\$/.test(JSON.stringify(data)), 'Response must never contain a bcrypt hash');
    return { status: response.status, data, headers: response.headers };
  }, close: () => new Promise((resolve, reject) => server.close((e) => e ? reject(e) : resolve())) };
}

test('authentication and authorization with disposable MySQL data', async (t) => {
  const fixture = await createAuthFixture();
  const config = validateAuthConfig({ secret: crypto.randomBytes(48).toString('hex'), expiresIn: '8h' });
  const authenticate = createAuthenticate({ users: fixture.users, jwtConfig: config });
  const app = createApp({ users: fixture.users, jwtConfig: config, loginLimit: 100,
    configureRoutes: (server) => {
      server.get('/test/admin', authenticate, authorizeRoles('admin'), (req, res) => res.json({ user: req.user }));
      server.get('/test/rider', authenticate, authorizeRoles('rider'), (req, res) => res.json({ user: req.user }));
      server.get('/test/no-auth', authorizeRoles('admin'), (req, res) => res.json({}));
      server.get('/test/error', () => { throw new Error('private-internal-database-details'); });
    } });
  const http = await listen(app);
  let adminToken;
  let riderToken;
  const credentials = (email) => ({ email, password: fixture.password });
  const signed = (payload = {}, options = {}, secret = config.secret) => jwt.sign(payload, secret,
    { algorithm: 'HS256', subject: String(fixture.ids.admin), issuer: config.issuer, audience: config.audience, expiresIn: '8h', ...options });
  try {
    await t.test('reject unsafe JWT configuration and wildcard CORS', () => {
      for (const secret of ['', 'short', 'x'.repeat(64), 'replace_with_a_cryptographically_random_secret']) assert.throws(() => validateAuthConfig({ secret, expiresIn: '8h' }));
      for (const expiresIn of ['8', '0h', '999d', '1ms']) assert.throws(() => validateAuthConfig({ secret: config.secret, expiresIn }));
      assert.throws(() => allowedOrigins('*')); assert.throws(() => allowedOrigins(''));
    });
    await t.test('admin and rider login, normalized email, safe user fields and JWT claims', async () => {
      const admin = await http.request('/api/auth/login', { body: credentials(' ADMIN@auth.example ') });
      assert.equal(admin.status, 200); assert.equal(admin.data.user.role, 'admin');
      assert.deepEqual(Object.keys(admin.data.user).sort(), ['email', 'id', 'name', 'role']);
      adminToken = admin.data.token;
      const claims = jwt.verify(adminToken, config.secret, { algorithms: ['HS256'] });
      assert.equal(claims.exp - claims.iat, 28800); assert.equal(claims.sub, String(fixture.ids.admin));
      const rider = await http.request('/api/auth/login', { body: credentials('rider@auth.example') });
      assert.equal(rider.status, 200); assert.equal(rider.data.user.role, 'rider'); assert.ok(rider.data.user.riderProfileId);
      riderToken = rider.data.token;
      assert.equal(admin.headers.get('cache-control'), 'no-store');
    });
    await t.test('unknown email, incorrect password and inactive account use the same rejection', async () => {
      const unknown = await http.request('/api/auth/login', { body: credentials('unknown@auth.example') });
      const wrong = await http.request('/api/auth/login', { body: { email: 'admin@auth.example', password: 'incorrect' } });
      const inactive = await http.request('/api/auth/login', { body: credentials('inactive@auth.example') });
      for (const response of [unknown, wrong, inactive]) { assert.equal(response.status, 401); assert.deepEqual(response.data, unknown.data); }
    });
    await t.test('invalid bodies, role override and malformed JSON are rejected', async () => {
      for (const body of [{}, [], { email: 1, password: {} }, { email: 'bad', password: 'x' },
        { ...credentials('admin@auth.example'), role: 'admin' }, { email: 'admin@auth.example', password: 'x'.repeat(73) }]) {
        assert.equal((await http.request('/api/auth/login', { body })).status, 400);
      }
      assert.equal((await http.request('/api/auth/login', { raw: '{broken' })).status, 400);
    });
    await t.test('missing, malformed, invalid signature, expired and wrong-algorithm JWTs', async () => {
      for (const token of [null, 'malformed', 'a.b.c', signed({}, {}, crypto.randomBytes(48).toString('hex')),
        signed({}, { expiresIn: -1 }), signed({}, { algorithm: 'HS384' }), signed({}, { issuer: 'wrong' }), signed({}, { audience: 'wrong' }),
        signed({}, { subject: 'not-an-id' })]) assert.equal((await http.request('/api/auth/me', { token })).status, 401);
      assert.equal((await http.request('/api/auth/me', { headers: { Authorization: 'Basic invalid' } })).status, 401);
      const noExpiry = jwt.sign({ sub: String(fixture.ids.admin), iss: config.issuer, aud: config.audience }, config.secret);
      assert.equal((await http.request('/api/auth/me', { token: noExpiry })).status, 401);
    });
    await t.test('me and backend role guards enforce both roles and cross-role denial', async () => {
      assert.equal((await http.request('/api/auth/me', { token: adminToken })).data.user.role, 'admin');
      assert.ok((await http.request('/api/auth/me', { token: riderToken })).data.user.riderProfileId);
      assert.equal((await http.request('/test/admin', { token: adminToken })).status, 200);
      assert.equal((await http.request('/test/rider', { token: riderToken })).status, 200);
      assert.equal((await http.request('/test/admin', { token: riderToken })).status, 403);
      assert.equal((await http.request('/test/rider', { token: adminToken })).status, 403);
      assert.equal((await http.request('/test/no-auth')).status, 401);
    });
    await t.test('current database role and activity override stale token claims', async () => {
      await fixture.db.execute("UPDATE users SET role='rider' WHERE id=?", [fixture.ids.admin]);
      assert.equal((await http.request('/test/admin', { token: adminToken })).status, 403);
      assert.equal((await http.request('/api/auth/me', { token: adminToken })).data.user.role, 'rider');
      await fixture.db.execute("UPDATE users SET role='admin', is_active=0 WHERE id=?", [fixture.ids.admin]);
      assert.equal((await http.request('/api/auth/me', { token: adminToken })).status, 401);
      await fixture.db.execute('DELETE FROM users WHERE id=?', [fixture.ids.admin]);
      assert.equal((await http.request('/api/auth/me', { token: adminToken })).status, 401);
    });
    await t.test('login rate limiter returns 429 and retry guidance', async () => {
      const limited = await listen(createApp({ users: fixture.users, jwtConfig: config, loginLimit: 2 }));
      try {
        for (let i = 0; i < 2; i++) assert.equal((await limited.request('/api/auth/login', { body: credentials('unknown@auth.example') })).status, 401);
        const blocked = await limited.request('/api/auth/login', { body: credentials('unknown@auth.example') });
        assert.equal(blocked.status, 429); assert.ok(blocked.headers.get('retry-after'));
      } finally { await limited.close(); }
    });
    await t.test('health endpoints, origin restrictions and unexpected error redaction', async () => {
      for (const route of ['/api/test', '/api/health', '/api/db-test']) assert.equal((await http.request(route)).status, 200);
      const failure = await http.request('/test/error'); assert.equal(failure.status, 500); assert.equal(failure.data.message, 'Internal server error.');
      assert.equal((await http.request('/api/health', { headers: { Origin: 'https://untrusted.example' } })).headers.get('access-control-allow-origin'), null);
      assert.equal((await http.request('/api/health', { headers: { Origin: allowedOrigins()[0] } })).headers.get('access-control-allow-origin'), allowedOrigins()[0]);
      const previous = env.nodeEnv;
      try {
        env.nodeEnv = 'production';
        const dbHealth = await http.request('/api/db-test');
        assert.equal(dbHealth.status, 200); assert.equal(dbHealth.data.database, undefined);
      } finally { env.nodeEnv = previous; }
    });
    await t.test('authentication database exceptions return generic errors', async () => {
      const brokenUsers = { ...fixture.users, findByEmail: async () => { throw new Error('private-connection-details'); } };
      const broken = await listen(createApp({ users: brokenUsers, jwtConfig: config }));
      try {
        const response = await broken.request('/api/auth/login', { body: credentials('admin@auth.example') });
        assert.equal(response.status, 500);
        assert.deepEqual(response.data, { success: false, message: 'Internal server error.' });
      } finally { await broken.close(); }
    });
  } finally { await http.close(); await fixture.close(); await pool.end(); }
});
