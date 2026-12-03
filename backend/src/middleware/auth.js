const jwt = require('jsonwebtoken');

const unauthorized = (res) => res.status(401).json({ success: false, message: 'Authentication required. Please sign in again.' });

function createAuthenticate({ users, jwtConfig }) {
  return async (req, res, next) => {
    const header = req.get('Authorization') || '';
    const match = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(header);
    if (!match || header.length > 4096) return unauthorized(res);
    let claims;
    try {
      claims = jwt.verify(match[1], jwtConfig.secret, {
        algorithms: [jwtConfig.algorithm], issuer: jwtConfig.issuer, audience: jwtConfig.audience,
      });
      if (typeof claims !== 'object' || !/^[1-9]\d*$/.test(claims.sub || '')
        || !Number.isSafeInteger(claims.exp) || !Number.isSafeInteger(claims.iat)) return unauthorized(res);
    } catch { return unauthorized(res); }
    try {
      const user = await users.findById(claims.sub);
      if (!user || Number(user.is_active) !== 1 || !['admin', 'rider'].includes(user.role)) return unauthorized(res);
      // Current database role is authoritative, even if the token contains an older role.
      req.user = await users.toSafeUser(user);
      next();
    } catch (error) { next(error); }
  };
}

function authorizeRoles(...roles) {
  if (!roles.length || roles.some((role) => !['admin', 'rider'].includes(role))) throw new Error('Unsupported authorization role');
  return (req, res, next) => {
    if (!req.user) return unauthorized(res);
    if (!roles.includes(req.user.role)) return res.status(403).json({ success: false, message: 'Access denied.' });
    next();
  };
}

module.exports = { createAuthenticate, authorizeRoles };
