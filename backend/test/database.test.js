const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const mysql = require('mysql2/promise');
const bcrypt = require('bcrypt');
const { parse } = require('csv-parse/sync');
const env = require('../src/config/env');
const { pool, createDatabasePool } = require('../src/config/database');
const { runMigrations } = require('../src/database/migrations/runMigrations');
const { seedFromCsv, validateDatasets } = require('../src/database/seeds/seedFromCsv');
const { validateDatabase } = require('../src/database/seeds/validateDatabase');

const migrationsDir = path.resolve(__dirname, '../src/database/migrations');
const initialSql = fs.readFileSync(path.join(migrationsDir, '001_init_schema.sql'), 'utf8');
const tables = ['users', 'stores', 'rider_profiles', 'orders', 'order_status_history'];
const readData = () => ['stores', 'riders', 'orders'].map((name) => parse(
  fs.readFileSync(path.resolve(__dirname, `../data/${name}.csv`)), { columns: true, skip_empty_lines: true, trim: true }
));
function removeTestDirectory(dir, prefix) {
  assert.equal(path.dirname(path.resolve(dir)), path.resolve(os.tmpdir()));
  assert.ok(path.basename(dir).startsWith(prefix));
  fs.rmSync(dir, { recursive: true });
}
function writeCsv(file, rows) {
  const columns = Object.keys(rows[0]);
  const quote = (value) => `"${String(value ?? '').replaceAll('"', '""')}"`;
  fs.writeFileSync(file, [columns.join(','), ...rows.map((row) => columns.map((key) => quote(row[key])).join(','))].join('\n'));
}
async function snapshot(db) {
  const output = {};
  for (const table of tables) {
    const [rows] = await db.query({ sql: `SELECT * FROM ${table} ORDER BY id`, dateStrings: true });
    output[table] = { count: rows.length, digest: crypto.createHash('sha256').update(JSON.stringify(rows)).digest('hex') };
  }
  return output;
}

test('Milestone 5 database integration (only generated disposable databases)', async (t) => {
  const admin = await mysql.createConnection({ host: env.db.host, port: env.db.port,
    user: env.db.user, password: env.db.password });
  // No caller-supplied database name can reach CREATE/DROP below.
  async function disposable(run) {
    const name = `beram_m5_test_${crypto.randomBytes(10).toString('hex')}`;
    assert.match(name, /^beram_m5_test_[a-f0-9]{20}$/);
    assert.notEqual(name, env.db.name);
    let created = false;
    let db;
    try {
      await admin.query(`CREATE DATABASE \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
      created = true;
      db = createDatabasePool(name);
      await run(db);
    } finally {
      if (db) await db.end();
      if (created) await admin.query(`DROP DATABASE \`${name}\``);
    }
  }
  try {
    await t.test('CSV rejects duplicate IDs, identities, references, dates, amounts, coordinates and capacity', () => {
      const original = readData();
      assert.doesNotThrow(() => validateDatasets(...original));
      const mutations = [
        (d) => { d[0][1].id = d[0][0].id; },
        (d) => { d[0][1].name = d[0][0].name.toUpperCase(); },
        (d) => { d[1][1].id = d[1][0].id; },
        (d) => { d[1][1].email = d[1][0].email.toUpperCase(); },
        (d) => { d[1][0].email = env.seed.adminEmail; },
        (d) => { d[2][1].order_number = d[2][0].order_number; },
        (d) => { d[2][0].amount = '-1'; },
        (d) => { d[2][0].amount = '0.001'; },
        (d) => { d[2][0].customer_latitude = ''; },
        (d) => { d[2][0].customer_latitude = '91'; },
        (d) => { d[2][0].source_order_date = '2026-02-30'; },
        (d) => { d[2][0].store_id = 'missing'; },
        (d) => { d[2].find((r) => r.status === 'rider_assigned').rider_id = 'missing'; },
        (d) => { const active = d[2].find((r) => r.status === 'rider_assigned'); d[2].push({ ...active, order_number: 'extra-active' }); },
      ];
      for (const mutate of mutations) { const data = structuredClone(original); mutate(data); assert.throws(() => validateDatasets(...data)); }
      const worldwide = structuredClone(original);
      worldwide[0][0].latitude = '0'; worldwide[0][0].longitude = '-73';
      assert.doesNotThrow(() => validateDatasets(...worldwide));
    });

    await t.test('fresh migration, repeat migration, seed twice, roles, hashes, history, UTC and operational preservation', async () => disposable(async (db) => {
      assert.deepEqual((await runMigrations({ databasePool: db })).applied, ['001_init_schema.sql']);
      assert.deepEqual((await runMigrations({ databasePool: db })).skipped, ['001_init_schema.sql']);
      const first = await seedFromCsv({ databasePool: db });
      assert.equal(first.orders.inserted, 200);
      const before = await snapshot(db);
      const second = await seedFromCsv({ databasePool: db });
      assert.equal(second.orders.inserted, 0);
      assert.equal(second.historyRows.inserted, 0);
      assert.deepEqual(await snapshot(db), before);
      const summary = await validateDatabase(db);
      assert.deepEqual(summary, { users: 11, stores: 5, riderProfiles: 10, orders: 200, historyRows: 885, maxActiveOrders: 2 });
      const [users] = await db.query('SELECT role, password_hash FROM users');
      assert.equal(users.filter((r) => r.role === 'admin').length, 1);
      assert.equal(users.filter((r) => r.role === 'rider').length, 10);
      for (const user of users) assert.ok(await bcrypt.compare(user.role === 'admin' ? env.seed.adminPassword : env.seed.riderPassword, user.password_hash));
      const connections = await Promise.all([db.getConnection(), db.getConnection()]);
      try {
        for (const connection of connections) {
          const [[row]] = await connection.query("SELECT @@session.time_zone AS tz, TIMESTAMPDIFF(SECOND, UTC_TIMESTAMP(), CURRENT_TIMESTAMP) AS skew, CAST('2026-01-02 03:04:05' AS DATETIME) AS sample");
          assert.equal(row.tz, '+00:00'); assert.equal(row.skew, 0);
          assert.equal(row.sample.toISOString(), '2026-01-02T03:04:05.000Z');
        }
      } finally { connections.forEach((c) => c.release()); }
      // A valid operational change must survive seeding, even though CSV still says placed.
      const [[order]] = await db.query("SELECT id FROM orders WHERE status='placed' LIMIT 1");
      const [[adminUser]] = await db.query("SELECT id FROM users WHERE role='admin'");
      await db.query("UPDATE orders SET status='accepted', accepted_at=DATE_ADD(created_at, INTERVAL 1 SECOND) WHERE id=?", [order.id]);
      await db.query("INSERT INTO order_status_history (order_id,old_status,new_status,changed_by,created_at) SELECT id,'placed','accepted',?,accepted_at FROM orders WHERE id=?", [adminUser.id, order.id]);
      const operational = await snapshot(db);
      await seedFromCsv({ databasePool: db });
      assert.deepEqual(await snapshot(db), operational);
      const fixtures = fs.mkdtempSync(path.join(os.tmpdir(), 'beram-seeds-'));
      try {
        const [stores, riders, orders] = readData();
        const active = orders.find((o) => o.status === 'rider_assigned');
        writeCsv(path.join(fixtures, 'stores.csv'), stores);
        writeCsv(path.join(fixtures, 'riders.csv'), riders.map((r) => ({ ...r, is_available: '1' })));
        writeCsv(path.join(fixtures, 'orders.csv'), [{ ...active, order_number: 'new-merged-capacity-conflict' }]);
        // Incoming CSV has only one active order; the existing rider already has two.
        await assert.rejects(seedFromCsv({ databasePool: db, dataDir: fixtures }), /exceeds two active orders/);
        assert.deepEqual(await snapshot(db), operational);
      } finally { removeTestDirectory(fixtures, 'beram-seeds-'); }
      // Existing incompatible mappings and history must be reported, never repaired silently.
      await db.query("UPDATE users SET role='rider' WHERE id=?", [adminUser.id]);
      await assert.rejects(seedFromCsv({ databasePool: db }), /non-admin/);
      await db.query("UPDATE users SET role='admin' WHERE id=?", [adminUser.id]);
      await db.query("UPDATE stores SET latitude=latitude+0.1 WHERE id=(SELECT id FROM (SELECT MIN(id) id FROM stores) s)");
      await assert.rejects(seedFromCsv({ databasePool: db }), /Store mapping conflict/);
    }));

    await t.test('adopt verified legacy schema; reject incompatible legacy schema', async () => disposable(async (db) => {
      for (const statement of initialSql.split(';').map((s) => s.trim()).filter(Boolean)) await db.query(statement);
      await db.query('ALTER TABLE users MODIFY name VARCHAR(100) NOT NULL');
      await assert.rejects(runMigrations({ databasePool: db }), /schema mismatch/);
      const [[count]] = await db.query('SELECT COUNT(*) AS n FROM schema_migrations'); assert.equal(count.n, 0);
      await db.query('ALTER TABLE users MODIFY name VARCHAR(120) NOT NULL');
      assert.equal((await runMigrations({ databasePool: db })).applied.length, 1);
    }));

    await t.test('failed DDL remains visible but migration is never marked applied', async () => disposable(async (db) => {
      await runMigrations({ databasePool: db });
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'beram-migrations-'));
      try {
        fs.writeFileSync(path.join(dir, '002_failure.sql'), 'CREATE TABLE ddl_probe (id INT); INVALID SQL;');
        await assert.rejects(runMigrations({ databasePool: db, migrationsDir: dir }), /Earlier DDL may remain applied/);
        await db.query('SELECT * FROM ddl_probe');
        const [[row]] = await db.query("SELECT COUNT(*) AS n FROM schema_migrations WHERE filename='002_failure.sql'"); assert.equal(row.n, 0);
      } finally { removeTestDirectory(dir, 'beram-migrations-'); }
    }));

    await t.test('database failure after earlier inserts rolls back the entire seed', async () => disposable(async (db) => {
      await runMigrations({ databasePool: db });
      await db.query("CREATE TRIGGER seed_failure BEFORE INSERT ON orders FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Intentional test failure'");
      await assert.rejects(seedFromCsv({ databasePool: db }), (e) => e.code === 'ER_SIGNAL_EXCEPTION');
      const counts = await snapshot(db);
      for (const entry of Object.values(counts)) assert.equal(entry.count, 0);
      await db.query('DROP TRIGGER seed_failure');
      await seedFromCsv({ databasePool: db });
      // Bad role and missing history are rejected before any new seed writes.
      const [[rider]] = await db.query("SELECT id FROM users WHERE role='rider' LIMIT 1");
      await db.query("UPDATE users SET role='admin' WHERE id=?", [rider.id]);
      await assert.rejects(seedFromCsv({ databasePool: db }), /must reference a rider/);
      await db.query("UPDATE users SET role='rider' WHERE id=?", [rider.id]);
      await db.query('DELETE FROM order_status_history WHERE id=(SELECT id FROM (SELECT MIN(id) id FROM order_status_history) h)');
      await assert.rejects(seedFromCsv({ databasePool: db }), /history/);
    }));
  } finally { await admin.end(); await pool.end(); }
});
