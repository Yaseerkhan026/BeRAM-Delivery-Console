// This verifier intentionally supports the simple DDL in 001_init_schema.sql only.
// Keep that migration immutable; future schema changes belong in new migrations.
const normalize = (value) => String(value ?? '').toLowerCase().replace(/[`\s()]/g, '');

async function verifyInitialSchema(connection, sql, { allowMissing = false } = {}) {
  for (const statement of sql.split(';').map((s) => s.trim()).filter(Boolean)) {
    const match = statement.match(/^CREATE TABLE IF NOT EXISTS (\w+) \(([\s\S]+)\) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci$/);
    if (!match) throw new Error('Unsupported initial schema definition; verification required.');
    const [, table, body] = match;
    const fail = (detail) => { throw new Error(`Initial schema mismatch: ${table}: ${detail}. No migration recorded.`); };
    const [tables] = await connection.query(
      'SELECT ENGINE, TABLE_COLLATION FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=?', [table]
    );
    if (!tables.length) {
      if (allowMissing) continue;
      fail('missing table');
    }
    if (tables[0].ENGINE !== 'InnoDB' || tables[0].TABLE_COLLATION !== 'utf8mb4_unicode_ci') fail('engine/collation');
    const [columns] = await connection.query(
      'SELECT * FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? ORDER BY ORDINAL_POSITION', [table]
    );
    const expectedColumns = [...body.matchAll(/^  (\w+) ((?:BIGINT UNSIGNED|VARCHAR\(\d+\)|ENUM\([^\n]+?\)|TINYINT\(1\)|DATETIME|DATE|DECIMAL\(\d+, \d+\))) (NOT NULL|NULL)([^\n]*)/gm)];
    if (columns.length !== expectedColumns.length) fail('column count');
    for (const [i, expected] of expectedColumns.entries()) {
      const [, name, type, nullable, suffix] = expected;
      const actual = columns[i];
      const defaultMatch = suffix.match(/DEFAULT (CURRENT_TIMESTAMP|'[^']*'|\d+)/);
      const defaultValue = defaultMatch ? defaultMatch[1].replace(/^'|'$/g, '') : null;
      if (actual.COLUMN_NAME !== name || normalize(actual.COLUMN_TYPE) !== normalize(type)
        || actual.IS_NULLABLE !== (nullable === 'NULL' ? 'YES' : 'NO')
        || normalize(actual.COLUMN_DEFAULT) !== normalize(defaultValue)
        || /auto_increment/i.test(actual.EXTRA) !== suffix.includes('AUTO_INCREMENT')
        || /on update/i.test(actual.EXTRA) !== suffix.includes('ON UPDATE')
        || (actual.COLLATION_NAME && actual.COLLATION_NAME !== 'utf8mb4_unicode_ci')) fail(`column ${name}`);
    }
    const [indexes] = await connection.query(
      'SELECT INDEX_NAME, NON_UNIQUE, COLUMN_NAME, SEQ_IN_INDEX, SUB_PART FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=?', [table]
    );
    for (const index of body.matchAll(/^  (PRIMARY KEY|UNIQUE KEY \w+|KEY \w+) \((\w+)\)/gm)) {
      const name = index[1] === 'PRIMARY KEY' ? 'PRIMARY' : index[1].split(' ').at(-1);
      const rows = indexes.filter((r) => r.INDEX_NAME === name);
      if (rows.length !== 1 || rows[0].COLUMN_NAME !== index[2] || rows[0].SUB_PART !== null
        || Number(rows[0].NON_UNIQUE) !== (index[1].startsWith('KEY ') ? 1 : 0)) fail(`index ${name}`);
    }
    const [foreignKeys] = await connection.query(`SELECT k.CONSTRAINT_NAME, k.COLUMN_NAME, k.REFERENCED_TABLE_NAME,
      k.REFERENCED_COLUMN_NAME, r.DELETE_RULE, r.UPDATE_RULE FROM information_schema.KEY_COLUMN_USAGE k
      JOIN information_schema.REFERENTIAL_CONSTRAINTS r ON r.CONSTRAINT_SCHEMA=k.CONSTRAINT_SCHEMA
      AND r.TABLE_NAME=k.TABLE_NAME AND r.CONSTRAINT_NAME=k.CONSTRAINT_NAME
      WHERE k.TABLE_SCHEMA=DATABASE() AND k.TABLE_NAME=?`, [table]);
    for (const fk of body.matchAll(/CONSTRAINT (\w+)\s+FOREIGN KEY \((\w+)\) REFERENCES (\w+)\((\w+)\)\s+ON DELETE (CASCADE|RESTRICT|SET NULL)\s+ON UPDATE (CASCADE)/g)) {
      const actual = foreignKeys.find((r) => r.CONSTRAINT_NAME === fk[1]);
      if (!actual || actual.COLUMN_NAME !== fk[2] || actual.REFERENCED_TABLE_NAME !== fk[3]
        || actual.REFERENCED_COLUMN_NAME !== fk[4] || actual.DELETE_RULE !== fk[5]
        || actual.UPDATE_RULE !== fk[6]) fail(`foreign key ${fk[1]}`);
    }
    if (table === 'orders') {
      const [checks] = await connection.query(`SELECT c.CHECK_CLAUSE, t.ENFORCED FROM information_schema.CHECK_CONSTRAINTS c
        JOIN information_schema.TABLE_CONSTRAINTS t USING (CONSTRAINT_SCHEMA, CONSTRAINT_NAME)
        WHERE t.TABLE_SCHEMA=DATABASE() AND t.TABLE_NAME='orders' AND t.CONSTRAINT_NAME='chk_orders_amount_positive'`);
      if (checks.length !== 1 || normalize(checks[0].CHECK_CLAUSE) !== 'amount>0' || checks[0].ENFORCED !== 'YES') fail('positive amount check');
    }
  }
}

module.exports = { verifyInitialSchema };
