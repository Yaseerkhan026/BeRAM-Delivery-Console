const env = require('./env');

function validateAuthConfig(config = env.jwt) {
  const secret = config.secret;
  if (typeof secret !== 'string' || Buffer.byteLength(secret) < 32 || new Set(secret).size < 12
    || /\s|change.?me|replace|your[_-]|example|password|secret/i.test(secret)) {
    throw new Error('JWT_SECRET must be a randomly generated secret of at least 32 bytes, not a placeholder.');
  }
  const duration = /^(\d+)(s|m|h|d)$/.exec(String(config.expiresIn));
  const seconds = duration ? Number(duration[1]) * { s: 1, m: 60, h: 3600, d: 86400 }[duration[2]] : 0;
  if (!Number.isSafeInteger(seconds) || seconds < 60 || seconds > 86400) {
    throw new Error('JWT_EXPIRES_IN must be an explicit duration between 60s and 24h (for example 8h).');
  }
  return { secret, expiresIn: seconds, algorithm: 'HS256', issuer: 'beram-delivery-api', audience: 'beram-delivery-console' };
}

function allowedOrigins(value = env.corsOrigin) {
  const origins = String(value).split(',').map((origin) => origin.trim()).filter(Boolean);
  if (!origins.length || origins.some((origin) => {
    try { const url = new URL(origin); return !['http:', 'https:'].includes(url.protocol) || url.origin !== origin; }
    catch { return true; }
  })) throw new Error('CORS_ORIGIN must contain explicit HTTP(S) origins, not a wildcard.');
  return origins;
}

module.exports = { validateAuthConfig, allowedOrigins };
