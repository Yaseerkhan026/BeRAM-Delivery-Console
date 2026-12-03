const mysql = require('mysql2');
const env = require('./env');

/**
 * Reusable MySQL connection pool shared across controllers and services.
 */
function createDatabasePool(database = env.db.name) {
  const rawPool = mysql.createPool({
    host: env.db.host,
    port: env.db.port,
    user: env.db.user,
    password: env.db.password,
    database,
    timezone: 'Z',
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,
    enableKeepAlive: true,
    keepAliveInitialDelay: 0,
  });
  // mysql2 queues this command before handing a new connection to its caller.
  // Driver timezone controls JS Date conversion; session timezone controls SQL defaults.
  rawPool.on('connection', (connection) => {
    connection.query("SET SESSION time_zone = '+00:00'", (error) => {
      if (error) connection.destroy();
    });
  });
  return rawPool.promise();
}

const pool = createDatabasePool();

/**
 * Verify MySQL connectivity by executing a lightweight SQL query.
 */
async function testConnection() {
  const [rows] = await pool.query('SELECT 1 AS result, DATABASE() AS databaseName');
  return rows[0];
}

module.exports = {
  pool,
  createDatabasePool,
  testConnection,
};
