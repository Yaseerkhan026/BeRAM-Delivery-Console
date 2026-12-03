const mysql = require('mysql2/promise');
const env = require('./env');

/**
 * Reusable MySQL connection pool shared across controllers and services.
 */
const pool = mysql.createPool({
  host: env.db.host,
  port: env.db.port,
  user: env.db.user,
  password: env.db.password,
  database: env.db.name,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  enableKeepAlive: true,
  keepAliveInitialDelay: 0,
});

/**
 * Verify MySQL connectivity by executing a lightweight SQL query.
 */
async function testConnection() {
  const [rows] = await pool.query('SELECT 1 AS result, DATABASE() AS databaseName');
  return rows[0];
}

module.exports = {
  pool,
  testConnection,
};
