const fs = require('fs');
const path = require('path');
const { pool } = require('../../config/database');
const { verifyInitialSchema } = require('./verifyInitialSchema');

/**
 * Execute all SQL migration files in order inside a non-destructive run.
 */
async function runMigrations({ databasePool = pool, migrationsDir = __dirname } = {}) {
  const sqlFiles = fs
    .readdirSync(migrationsDir)
    .filter((file) => file.endsWith('.sql'))
    .sort();

  const connection = await databasePool.getConnection();
  let lockName;
  let locked = false;
  const results = { applied: [], skipped: [] };
  try {
    const [[database]] = await connection.query('SELECT DATABASE() AS name');
    lockName = `beram:migrate:${database.name}`;
    const [[lock]] = await connection.query('SELECT GET_LOCK(?, 10) AS acquired', [lockName]);
    if (Number(lock.acquired) !== 1) throw new Error('Another migration is running.');
    locked = true;
    await connection.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      filename VARCHAR(191) NOT NULL PRIMARY KEY,
      applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    const [applied] = await connection.query('SELECT filename FROM schema_migrations');
    const appliedNames = new Set(applied.map((row) => row.filename));
    for (const file of sqlFiles) {
      if (appliedNames.has(file)) {
        results.skipped.push(file);
        continue;
      }
      const filePath = path.join(migrationsDir, file);
      const sqlContent = fs.readFileSync(filePath, 'utf8');
      const statements = sqlContent
        .split(';')
        .map((stmt) => stmt.trim())
        .filter(Boolean);

      try {
        if (file === '001_init_schema.sql') {
          await verifyInitialSchema(connection, sqlContent, { allowMissing: true });
        }
        // MySQL DDL implicitly commits. Do not claim transaction rollback can undo it.
        for (const statement of statements) await connection.query(statement);
        if (file === '001_init_schema.sql') await verifyInitialSchema(connection, sqlContent);
        await connection.query('INSERT INTO schema_migrations (filename) VALUES (?)', [file]);
      } catch (error) {
        const failure = new Error(`Migration ${file} failed; not recorded. Earlier DDL may remain applied. Inspect the schema before retrying. ${error.code || error.message}`);
        failure.code = error.code || 'MIGRATION_FAILED';
        throw failure;
      }
      results.applied.push(file);
    }
    return results;
  } finally {
    try {
      if (locked) await connection.query('SELECT RELEASE_LOCK(?)', [lockName]);
    } finally { connection.release(); }
  }
}

if (require.main === module) {
  runMigrations()
    .then(async (results) => {
      console.log('Database migrations completed:', JSON.stringify(results));
      await pool.end();
      process.exit(0);
    })
    .catch(async (error) => {
      console.error(`Migration failed (${error.code || 'MIGRATION_ERROR'}): ${error.message}`);
      await pool.end();
      process.exit(1);
    });
}

module.exports = { runMigrations };
