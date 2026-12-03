const path = require('path');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

/**
 * Centralized runtime configuration loaded from environment variables.
 */
const env = {
  port: Number(process.env.PORT) || 5000,
  nodeEnv: process.env.NODE_ENV || 'development',
  corsOrigin: process.env.CORS_ORIGIN || (process.env.NODE_ENV === 'production' ? '' : 'http://localhost:5173'),
  jwt: {
    secret: process.env.JWT_SECRET || '',
    expiresIn: process.env.JWT_EXPIRES_IN || '8h',
  },
  db: {
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    name: process.env.DB_NAME || 'beram_delivery',
  },
  seed: {
    adminName: process.env.SEED_ADMIN_NAME || 'BeRAM Admin',
    adminEmail: process.env.SEED_ADMIN_EMAIL || 'admin@beram.local',
    adminPassword: process.env.SEED_ADMIN_PASSWORD || '',
    riderPassword: process.env.SEED_RIDER_PASSWORD || '',
    bcryptSaltRounds: Number(process.env.BCRYPT_SALT_ROUNDS) || 10,
  },
};

module.exports = env;
