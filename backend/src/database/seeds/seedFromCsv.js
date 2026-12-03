const fs = require('fs');
const path = require('path');
const bcrypt = require('bcrypt');
const { parse } = require('csv-parse/sync');
const env = require('../../config/env');
const { pool } = require('../../config/database');
const { validateDatabase } = require('./validateDatabase');

const ALLOWED_STATUSES = new Set([
  'placed',
  'accepted',
  'rider_assigned',
  'picked_up',
  'delivered',
  'cancelled',
]);

const ACTIVE_ASSIGNED_STATUSES = new Set(['rider_assigned', 'picked_up']);
const RIDER_REQUIRED_STATUSES = new Set(['rider_assigned', 'picked_up', 'delivered']);
const RIDER_FORBIDDEN_STATUSES = new Set(['placed', 'accepted', 'cancelled']);

function readCsvFile(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  return parse(raw, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
  });
}

function parseCoordinate(value, min, max, label) {
  const num = Number(value);
  if (value === null || value === undefined || String(value).trim() === '' || !Number.isFinite(num) || num < min || num > max) {
    throw new Error(`Invalid coordinate for ${label}`);
  }
  return Number(num.toFixed(7));
}

function parsePositiveAmount(value, label) {
  const num = Number(value);
  if (!Number.isFinite(num) || Number(num.toFixed(2)) <= 0 || num > 99999999.99) {
    throw new Error(`Invalid positive amount for ${label}: ${value}`);
  }
  return Number(num.toFixed(2));
}

function parseCsvBoolean(value, label) {
  if (value === '1' || value === 1 || value === true || value === 'true') return 1;
  if (value === '0' || value === 0 || value === false || value === 'false') return 0;
  throw new Error(`Invalid boolean flag for ${label}: ${value}`);
}

function addMinutes(date, minutes) {
  return new Date(date.getTime() + minutes * 60 * 1000);
}

function formatMysqlDatetime(date) {
  if (!date) return null;
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(
    date.getUTCDate()
  )} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(
    date.getUTCSeconds()
  )}`;
}

function assertChronological(sequence, orderNumber) {
  for (let i = 1; i < sequence.length; i += 1) {
    if (sequence[i].getTime() < sequence[i - 1].getTime()) {
      throw new Error(`Non-chronological timestamps for order ${orderNumber}`);
    }
  }
}

/**
 * Build coherent order timestamps and status transition history entries.
 */
function buildOrderTimeline(order, index, baseNow, adminUserId, riderUserId) {
  const status = order.status;
  let createdAt;
  let acceptedAt = null;
  let riderAssignedAt = null;
  let pickedUpAt = null;
  let deliveredAt = null;
  let cancelledAt = null;
  const history = [];

  if (status === 'placed') {
    createdAt = new Date(baseNow.getTime() - (10 - (index % 10)) * 1000);
    history.push({ oldStatus: null, newStatus: 'placed', changedBy: null, at: createdAt });
  } else if (status === 'accepted') {
    createdAt = addMinutes(baseNow, -15 + (index % 10));
    acceptedAt = addMinutes(createdAt, 1);
    assertChronological([createdAt, acceptedAt], order.order_number);
    history.push({ oldStatus: null, newStatus: 'placed', changedBy: null, at: createdAt });
    history.push({ oldStatus: 'placed', newStatus: 'accepted', changedBy: adminUserId, at: acceptedAt });
  } else if (status === 'rider_assigned') {
    createdAt = addMinutes(baseNow, -25 + (index % 10));
    acceptedAt = addMinutes(createdAt, 1);
    riderAssignedAt = addMinutes(createdAt, 3);
    assertChronological([createdAt, acceptedAt, riderAssignedAt], order.order_number);
    history.push({ oldStatus: null, newStatus: 'placed', changedBy: null, at: createdAt });
    history.push({ oldStatus: 'placed', newStatus: 'accepted', changedBy: adminUserId, at: acceptedAt });
    history.push({
      oldStatus: 'accepted',
      newStatus: 'rider_assigned',
      changedBy: adminUserId,
      at: riderAssignedAt,
    });
  } else if (status === 'picked_up') {
    createdAt = addMinutes(baseNow, -35 + (index % 10));
    acceptedAt = addMinutes(createdAt, 1);
    riderAssignedAt = addMinutes(createdAt, 3);
    pickedUpAt = addMinutes(createdAt, 8);
    assertChronological([createdAt, acceptedAt, riderAssignedAt, pickedUpAt], order.order_number);
    history.push({ oldStatus: null, newStatus: 'placed', changedBy: null, at: createdAt });
    history.push({ oldStatus: 'placed', newStatus: 'accepted', changedBy: adminUserId, at: acceptedAt });
    history.push({
      oldStatus: 'accepted',
      newStatus: 'rider_assigned',
      changedBy: adminUserId,
      at: riderAssignedAt,
    });
    history.push({
      oldStatus: 'rider_assigned',
      newStatus: 'picked_up',
      changedBy: riderUserId,
      at: pickedUpAt,
    });
  } else if (status === 'cancelled') {
    const historicalBase = order.source_order_date
      ? new Date(`${order.source_order_date}T10:00:00Z`)
      : addMinutes(baseNow, -1440);
    createdAt = historicalBase;
    cancelledAt = addMinutes(createdAt, 2);
    assertChronological([createdAt, cancelledAt], order.order_number);
    history.push({ oldStatus: null, newStatus: 'placed', changedBy: null, at: createdAt });
    history.push({
      oldStatus: 'placed',
      newStatus: 'cancelled',
      changedBy: adminUserId,
      at: cancelledAt,
    });
  } else if (status === 'delivered') {
    const historicalBase = order.source_order_date
      ? new Date(`${order.source_order_date}T10:00:00Z`)
      : addMinutes(baseNow, -2880);
    createdAt = historicalBase;
    acceptedAt = addMinutes(createdAt, 2);
    riderAssignedAt = addMinutes(createdAt, 5);
    pickedUpAt = addMinutes(createdAt, 12);
    deliveredAt = addMinutes(createdAt, 28);
    assertChronological(
      [createdAt, acceptedAt, riderAssignedAt, pickedUpAt, deliveredAt],
      order.order_number
    );
    history.push({ oldStatus: null, newStatus: 'placed', changedBy: null, at: createdAt });
    history.push({ oldStatus: 'placed', newStatus: 'accepted', changedBy: adminUserId, at: acceptedAt });
    history.push({
      oldStatus: 'accepted',
      newStatus: 'rider_assigned',
      changedBy: adminUserId,
      at: riderAssignedAt,
    });
    history.push({
      oldStatus: 'rider_assigned',
      newStatus: 'picked_up',
      changedBy: riderUserId,
      at: pickedUpAt,
    });
    history.push({
      oldStatus: 'picked_up',
      newStatus: 'delivered',
      changedBy: riderUserId,
      at: deliveredAt,
    });
  }

  return {
    createdAt: formatMysqlDatetime(createdAt),
    acceptedAt: formatMysqlDatetime(acceptedAt),
    riderAssignedAt: formatMysqlDatetime(riderAssignedAt),
    pickedUpAt: formatMysqlDatetime(pickedUpAt),
    deliveredAt: formatMysqlDatetime(deliveredAt),
    cancelledAt: formatMysqlDatetime(cancelledAt),
    history: history.map((entry) => ({
      ...entry,
      at: formatMysqlDatetime(entry.at),
    })),
  };
}

/**
 * Validate all parsed CSV datasets and enforce business rules prior to database writes.
 */
function validateDatasets(storesRaw, ridersRaw, ordersRaw) {
  const unique = (rows, field, label) => {
    const values = new Set();
    for (const row of rows) {
      const value = String(row[field] ?? '').trim().normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
      if (!value || values.has(value)) throw new Error(`Missing or duplicate ${label}`);
      values.add(value);
    }
  };
  unique(storesRaw, 'id', 'store ID');
  unique(storesRaw, 'name', 'store name');
  unique(ridersRaw, 'id', 'rider ID');
  unique(ridersRaw, 'email', 'rider email');
  unique(ordersRaw, 'order_number', 'order number');
  if (storesRaw.some((row) => !row.address)) throw new Error('Missing store address');
  if (ridersRaw.some((r) => r.email.toLowerCase() === env.seed.adminEmail.toLowerCase())) {
    throw new Error('Admin email must not also identify a rider');
  }
  const stores = storesRaw.map((row) => ({
    csvId: String(row.id),
    name: row.name,
    address: row.address,
    latitude: parseCoordinate(row.latitude, -90, 90, `store(${row.id}).latitude`),
    longitude: parseCoordinate(row.longitude, -180, 180, `store(${row.id}).longitude`),
  }));

  const storeMap = new Map(stores.map((s) => [s.csvId, s]));
  if (storeMap.size !== stores.length) {
    throw new Error('Duplicate store IDs found in stores.csv');
  }

  const riderEmails = new Set();
  const riders = ridersRaw.map((row) => {
    if (!row.name || !row.email) {
      throw new Error(`Missing rider name or email for rider ID ${row.id}`);
    }
    if (riderEmails.has(row.email)) {
      throw new Error(`Duplicate rider email found in riders.csv: ${row.email}`);
    }
    riderEmails.add(row.email);
    return {
      csvId: String(row.id),
      name: row.name,
      email: row.email,
      phone: row.phone || null,
      currentLatitude: parseCoordinate(
        row.current_latitude,
        -90,
        90,
        `rider(${row.id}).current_latitude`
      ),
      currentLongitude: parseCoordinate(
        row.current_longitude,
        -180,
        180,
        `rider(${row.id}).current_longitude`
      ),
      isAvailable: parseCsvBoolean(row.is_available, `rider(${row.id}).is_available`),
    };
  });

  const riderMap = new Map(riders.map((r) => [r.csvId, r]));
  const orderNumbers = new Set();
  const activeOrdersByRider = new Map();

  const orders = ordersRaw.map((row) => {
    if (!row.customer_name || !row.customer_address) throw new Error('Missing customer name or address');
    if (row.source_order_date) {
      const date = new Date(`${row.source_order_date}T00:00:00Z`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(row.source_order_date) || !Number.isFinite(date.getTime())
        || date.toISOString().slice(0, 10) !== row.source_order_date) throw new Error('Invalid source_order_date');
    }
    if (!row.order_number) {
      throw new Error('Order row missing order_number');
    }
    if (orderNumbers.has(row.order_number)) {
      throw new Error(`Duplicate order_number in orders.csv: ${row.order_number}`);
    }
    orderNumbers.add(row.order_number);

    if (!ALLOWED_STATUSES.has(row.status)) {
      throw new Error(`Invalid status '${row.status}' for order ${row.order_number}`);
    }

    const csvStoreId = String(row.store_id);
    if (!storeMap.has(csvStoreId)) {
      throw new Error(`Invalid store_id '${csvStoreId}' for order ${row.order_number}`);
    }

    const csvRiderId = row.rider_id ? String(row.rider_id) : null;
    if (RIDER_REQUIRED_STATUSES.has(row.status) && !csvRiderId) {
      throw new Error(`Order ${row.order_number} with status '${row.status}' requires a rider_id`);
    }
    if (RIDER_FORBIDDEN_STATUSES.has(row.status) && csvRiderId) {
      throw new Error(
        `Order ${row.order_number} with status '${row.status}' must not have a rider_id`
      );
    }
    if (csvRiderId && !riderMap.has(csvRiderId)) {
      throw new Error(`Invalid rider_id '${csvRiderId}' for order ${row.order_number}`);
    }

    if (ACTIVE_ASSIGNED_STATUSES.has(row.status)) {
      const count = (activeOrdersByRider.get(csvRiderId) || 0) + 1;
      if (count > 2) {
        throw new Error(`Rider ${csvRiderId} exceeds maximum of 2 active orders`);
      }
      activeOrdersByRider.set(csvRiderId, count);
    }

    return {
      order_number: row.order_number,
      csvStoreId,
      csvRiderId,
      customer_name: row.customer_name,
      customer_phone: row.customer_phone || null,
      customer_address: row.customer_address,
      customer_latitude: parseCoordinate(
        row.customer_latitude,
        -90,
        90,
        `order(${row.order_number}).customer_latitude`
      ),
      customer_longitude: parseCoordinate(
        row.customer_longitude,
        -180,
        180,
        `order(${row.order_number}).customer_longitude`
      ),
      amount: parsePositiveAmount(row.amount, `order(${row.order_number}).amount`),
      category: row.category || null,
      source_order_date: row.source_order_date || null,
      status: row.status,
    };
  });

  for (const rider of riders) {
    const activeCount = activeOrdersByRider.get(rider.csvId) || 0;
    const expectedAvailable = activeCount < 2 ? 1 : 0;
    if (rider.isAvailable !== expectedAvailable) {
      throw new Error(
        `Rider ${rider.csvId} is_available=${rider.isAvailable} conflicts with active orders=${activeCount}`
      );
    }
  }

  return { stores, riders, orders };
}

/**
 * Idempotently seed stores, admin & rider accounts, rider profiles, orders, and status history.
 */
async function seedFromCsv({ databasePool = pool, dataDir = path.resolve(__dirname, '../../../data') } = {}) {
  if (!env.seed.adminPassword || !env.seed.riderPassword) {
    throw new Error(
      'SEED_ADMIN_PASSWORD and SEED_RIDER_PASSWORD must be configured in backend/.env before seeding.'
    );
  }

  const storesRaw = readCsvFile(path.join(dataDir, 'stores.csv'));
  const ridersRaw = readCsvFile(path.join(dataDir, 'riders.csv'));
  const ordersRaw = readCsvFile(path.join(dataDir, 'orders.csv'));

  const { stores, riders, orders } = validateDatasets(storesRaw, ridersRaw, ordersRaw);

  const adminPasswordHash = await bcrypt.hash(env.seed.adminPassword, env.seed.bcryptSaltRounds);
  const riderPasswordHashes = await Promise.all(
    riders.map(() => bcrypt.hash(env.seed.riderPassword, env.seed.bcryptSaltRounds))
  );

  const stats = {
    stores: { inserted: 0, existing: 0 },
    users: { inserted: 0, existing: 0 },
    riderProfiles: { inserted: 0, existing: 0 },
    orders: { inserted: 0, existing: 0 },
    historyRows: { inserted: 0 },
  };

  const connection = await databasePool.getConnection();
  let lockName;
  let locked = false;
  try {
    const [[database]] = await connection.query('SELECT DATABASE() AS name');
    lockName = `beram:seed:${database.name}`;
    const [[lock]] = await connection.query('SELECT GET_LOCK(?, 10) AS acquired', [lockName]);
    if (Number(lock.acquired) !== 1) throw new Error('Another seed is running.');
    locked = true;
    await connection.beginTransaction();
    await validateDatabase(connection);

    // 1. Seed Admin account
    const [existingAdmins] = await connection.query(
      'SELECT id, role FROM users WHERE email = ? LIMIT 1',
      [env.seed.adminEmail]
    );
    let adminUserId;
    if (existingAdmins.length > 0) {
      if (existingAdmins[0].role !== 'admin') throw new Error('Existing admin email belongs to a non-admin user');
      adminUserId = existingAdmins[0].id;
      stats.users.existing += 1;
    } else {
      const [adminResult] = await connection.query(
        'INSERT INTO users (name, email, password_hash, role, is_active) VALUES (?, ?, ?, ?, ?)',
        [env.seed.adminName, env.seed.adminEmail, adminPasswordHash, 'admin', 1]
      );
      adminUserId = adminResult.insertId;
      stats.users.inserted += 1;
    }

    // 2. Seed Stores and map CSV store IDs to DB IDs
    const storeIdMap = new Map();
    for (const store of stores) {
      const [existingStores] = await connection.query(
        'SELECT id, address, latitude, longitude FROM stores WHERE name = ? LIMIT 1',
        [store.name]
      );
      if (existingStores.length > 0) {
        const existing = existingStores[0];
        if ([...storeIdMap.values()].some((id) => String(id) === String(existing.id))) {
          throw new Error('Multiple CSV stores resolve to the same database store');
        }
        if (existing.address !== store.address || Number(existing.latitude) !== store.latitude
          || Number(existing.longitude) !== store.longitude) throw new Error(`Store mapping conflict for CSV ID ${store.csvId}`);
        storeIdMap.set(store.csvId, existingStores[0].id);
        stats.stores.existing += 1;
      } else {
        const [storeResult] = await connection.query(
          'INSERT INTO stores (name, address, latitude, longitude) VALUES (?, ?, ?, ?)',
          [store.name, store.address, store.latitude, store.longitude]
        );
        storeIdMap.set(store.csvId, storeResult.insertId);
        stats.stores.inserted += 1;
      }
    }

    // 3. Seed Rider users + rider_profiles and map CSV rider IDs to DB user IDs
    const riderUserIdMap = new Map();
    for (let i = 0; i < riders.length; i += 1) {
      const rider = riders[i];
      const [existingUsers] = await connection.query(
        'SELECT id, role FROM users WHERE email = ? LIMIT 1',
        [rider.email]
      );
      let riderUserId;
      if (existingUsers.length > 0) {
        if (existingUsers[0].role !== 'rider') throw new Error(`Rider mapping conflict for CSV ID ${rider.csvId}: expected rider role`);
        riderUserId = existingUsers[0].id;
        stats.users.existing += 1;
      } else {
        const [userResult] = await connection.query(
          'INSERT INTO users (name, email, password_hash, role, is_active) VALUES (?, ?, ?, ?, ?)',
          [rider.name, rider.email, riderPasswordHashes[i], 'rider', 1]
        );
        riderUserId = userResult.insertId;
        stats.users.inserted += 1;
      }

      if ([...riderUserIdMap.values()].some((id) => String(id) === String(riderUserId))) {
        throw new Error('Multiple CSV riders resolve to the same database user');
      }
      riderUserIdMap.set(rider.csvId, riderUserId);

      const [existingProfiles] = await connection.query(
        'SELECT id FROM rider_profiles WHERE user_id = ? LIMIT 1',
        [riderUserId]
      );
      if (existingProfiles.length > 0) {
        stats.riderProfiles.existing += 1;
      } else {
        await connection.query(
          `INSERT INTO rider_profiles
             (user_id, phone, current_latitude, current_longitude, is_available)
           VALUES (?, ?, ?, ?, ?)`,
          [
            riderUserId,
            rider.phone,
            rider.currentLatitude,
            rider.currentLongitude,
            rider.isAvailable,
          ]
        );
        stats.riderProfiles.inserted += 1;
      }
    }

    // 4. Seed Orders + Order Status History idempotently
    const baseNow = new Date();
    for (let i = 0; i < orders.length; i += 1) {
      const order = orders[i];
      const [existingOrders] = await connection.query(
        'SELECT id, order_number, store_id FROM orders WHERE order_number = ? LIMIT 1',
        [order.order_number]
      );

      if (existingOrders.length > 0) {
        if (existingOrders[0].order_number !== order.order_number) throw new Error('CSV order identifier conflicts under database collation');
        if (String(existingOrders[0].store_id) !== String(storeIdMap.get(order.csvStoreId))) {
          throw new Error(`Order ${existingOrders[0].id} store mapping conflicts with CSV`);
        }
        stats.orders.existing += 1;
        continue;
      }

      const dbStoreId = storeIdMap.get(order.csvStoreId);
      const dbRiderId = order.csvRiderId ? riderUserIdMap.get(order.csvRiderId) : null;
      const timeline = buildOrderTimeline(order, i, baseNow, adminUserId, dbRiderId);

      const [orderResult] = await connection.query(
        `INSERT INTO orders (
           order_number, store_id, rider_id,
           customer_name, customer_phone, customer_address,
           customer_latitude, customer_longitude,
           amount, category, source_order_date, status,
           accepted_at, rider_assigned_at, picked_up_at, delivered_at, cancelled_at,
           created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          order.order_number,
          dbStoreId,
          dbRiderId,
          order.customer_name,
          order.customer_phone,
          order.customer_address,
          order.customer_latitude,
          order.customer_longitude,
          order.amount,
          order.category,
          order.source_order_date,
          order.status,
          timeline.acceptedAt,
          timeline.riderAssignedAt,
          timeline.pickedUpAt,
          timeline.deliveredAt,
          timeline.cancelledAt,
          timeline.createdAt,
        ]
      );

      const orderId = orderResult.insertId;
      stats.orders.inserted += 1;

      for (const entry of timeline.history) {
        await connection.query(
          `INSERT INTO order_status_history (order_id, old_status, new_status, changed_by, created_at)
           VALUES (?, ?, ?, ?, ?)`,
          [orderId, entry.oldStatus, entry.newStatus, entry.changedBy, entry.at]
        );
        stats.historyRows.inserted += 1;
      }
    }

    // Check actual combined database state, not just the incoming CSV capacity.
    await validateDatabase(connection);
    await connection.commit();
    return stats;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    try {
      if (locked) await connection.query('SELECT RELEASE_LOCK(?)', [lockName]);
    } finally { connection.release(); }
  }
}

if (require.main === module) {
  seedFromCsv()
    .then(async (stats) => {
      console.log('Seed completed:', JSON.stringify(stats));
      await pool.end();
      process.exit(0);
    })
    .catch(async (error) => {
      console.error(error.code ? `Seed failed (${error.code}). No seed changes committed.` : `Seed failed: ${error.message}`);
      await pool.end();
      process.exit(1);
    });
}

module.exports = { seedFromCsv, validateDatasets };
