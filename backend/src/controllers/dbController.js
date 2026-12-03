const env = require('../config/env');
const { testConnection } = require('../config/database');

/**
 * Verify live MySQL database connectivity with a real SQL query.
 */
async function getDbTest(req, res) {
  try {
    const row = await testConnection();
    res.status(200).json({
      success: true,
      message: 'MySQL database connection successful.',
      database: row.databaseName || env.db.name,
      result: row.result,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    const errorCode = error.code || 'DB_CONNECTION_ERROR';
    console.error(`Database test failed (${errorCode}): ${error.message}`);

    res.status(500).json({
      success: false,
      message: 'Database connection failed.',
      errorCode,
    });
  }
}

module.exports = {
  getDbTest,
};
