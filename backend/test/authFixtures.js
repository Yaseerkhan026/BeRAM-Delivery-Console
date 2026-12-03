const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const mysql = require('mysql2/promise');
const bcrypt = require('bcrypt');
const env = require('../src/config/env');
const { createDatabasePool } = require('../src/config/database');
const { runMigrations } = require('../src/database/migrations/runMigrations');
const { createUserRepository } = require('../src/models/userRepository');

async function createAuthFixture({ password = crypto.randomBytes(24).toString('hex') } = {}) {
  const name = `beram_m6_test_${crypto.randomBytes(10).toString('hex')}`;
  assert.match(name, /^beram_m6_test_[a-f0-9]{20}$/);
  assert.notEqual(name, env.db.name);
  const admin = await mysql.createConnection({ host: env.db.host, port: env.db.port, user: env.db.user, password: env.db.password });
  let created = false;
  let db;
  async function close() {
    try { if (db) await db.end(); }
    finally {
      try { if (created) await admin.query(`DROP DATABASE \`${name}\``); }
      finally { await admin.end(); }
    }
  }
  try {
    await admin.query(`CREATE DATABASE \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    created = true;
    db = createDatabasePool(name);
    await runMigrations({ databasePool: db });
    const hash = await bcrypt.hash(password, 10);
    const ids = {};
    for (const [label, role, active] of [['admin', 'admin', 1], ['rider', 'rider', 1], ['inactive', 'rider', 0]]) {
      const [result] = await db.execute('INSERT INTO users (name,email,password_hash,role,is_active) VALUES (?,?,?,?,?)',
        [`Test ${label}`, `${label}@auth.example`, hash, role, active]);
      ids[label] = result.insertId;
      if (role === 'rider') await db.execute('INSERT INTO rider_profiles (user_id,current_latitude,current_longitude) VALUES (?,26.9,75.8)', [result.insertId]);
    }
    return { db, ids, password, users: createUserRepository(db), close };
  } catch (error) { await close(); throw error; }
}

module.exports = { createAuthFixture };
