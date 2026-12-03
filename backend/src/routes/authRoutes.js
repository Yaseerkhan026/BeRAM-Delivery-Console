const express = require('express');
const bcrypt = require('bcrypt');
const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');
const { rateLimit } = require('express-rate-limit');
const { createAuthenticate } = require('../middleware/auth');

// Unknown accounts still perform a bcrypt comparison to reduce timing differences.
const dummyHash = bcrypt.hashSync(crypto.randomBytes(32).toString('hex'), 10);

function createAuthRoutes({ users, jwtConfig, loginLimit = 10 }) {
  const router = express.Router();
  router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: loginLimit,
    standardHeaders: 'draft-8', legacyHeaders: false,
    message: { success: false, message: 'Too many sign-in attempts. Please try again later.' },
  });
  router.post('/login', limiter, async (req, res, next) => {
    const body = req.body;
    if (!body || Array.isArray(body) || typeof body !== 'object'
      || Object.keys(body).some((key) => !['email', 'password'].includes(key))
      || typeof body.email !== 'string' || typeof body.password !== 'string'
      || body.email.trim().length > 191 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email.trim())
      || !body.password.length || Buffer.byteLength(body.password, 'utf8') > 72) {
      return res.status(400).json({ success: false, message: 'Enter a valid email and password (maximum 72 UTF-8 bytes).' });
    }
    try {
      const user = await users.findByEmail(body.email.trim().toLowerCase());
      const matches = await bcrypt.compare(body.password, user?.password_hash || dummyHash);
      if (!user || !matches || Number(user.is_active) !== 1 || !['admin', 'rider'].includes(user.role)) {
        return res.status(401).json({ success: false, message: 'Invalid email or password.' });
      }
      const token = jwt.sign({ role: user.role }, jwtConfig.secret, {
        algorithm: jwtConfig.algorithm, subject: String(user.id), expiresIn: jwtConfig.expiresIn,
        issuer: jwtConfig.issuer, audience: jwtConfig.audience,
      });
      res.json({ success: true, token, expiresIn: jwtConfig.expiresIn, user: await users.toSafeUser(user) });
    } catch (error) { next(error); }
  });
  router.get('/me', createAuthenticate({ users, jwtConfig }), (req, res) => {
    res.json({ success: true, user: req.user });
  });
  return router;
}

module.exports = { createAuthRoutes };
