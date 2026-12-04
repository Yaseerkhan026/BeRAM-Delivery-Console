const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const mysql = require('mysql2/promise');
const bcrypt = require('bcrypt');
const env = require('../src/config/env');
const { pool, createDatabasePool } = require('../src/config/database');
const { runMigrations } = require('../src/database/migrations/runMigrations');
const { createUserRepository } = require('../src/models/userRepository');
const { createOrderRepository } = require('../src/models/orderRepository');
const { createStoreRepository } = require('../src/models/storeRepository');
const { createRiderRepository } = require('../src/models/riderRepository');
const { validateAuthConfig } = require('../src/config/auth');
const { createApp } = require('../src/server');

async function createOrderFixture() {
  const databaseName = `beram_m7_test_${crypto.randomBytes(10).toString('hex')}`;
  assert.match(databaseName, /^beram_m7_test_[a-f0-9]{20}$/);
  assert.notEqual(databaseName, env.db.name);

  const adminConnection = await mysql.createConnection({
    host: env.db.host,
    port: env.db.port,
    user: env.db.user,
    password: env.db.password,
  });
  let created = false;
  let databasePool;

  async function close() {
    try {
      if (databasePool) await databasePool.end();
    } finally {
      try {
        if (created) await adminConnection.query(`DROP DATABASE \`${databaseName}\``);
      } finally {
        await adminConnection.end();
      }
    }
  }

  try {
    await adminConnection.query(
      `CREATE DATABASE \`${databaseName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
    );
    created = true;
    databasePool = createDatabasePool(databaseName);
    await runMigrations({ databasePool });

    const password = crypto.randomBytes(24).toString('hex');
    const passwordHash = await bcrypt.hash(password, 4);
    const [adminResult] = await databasePool.execute(
      'INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)',
      ['Milestone 7 Admin', 'admin@m7.test', passwordHash, 'admin']
    );
    const adminUserId = adminResult.insertId;

    const riderIds = {};
    for (const [label, email] of [['first', 'first-rider@m7.test'], ['second', 'second-rider@m7.test']]) {
      const [userResult] = await databasePool.execute(
        'INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)',
        [`${label} Rider`, email, passwordHash, 'rider']
      );
      const userId = userResult.insertId;
      const [profileResult] = await databasePool.execute(
        `INSERT INTO rider_profiles (
          user_id, current_latitude, current_longitude, is_available
        ) VALUES (?, ?, ?, ?)`,
        [userId, 26.9, 75.8, 1]
      );
      riderIds[label] = { userId, profileId: profileResult.insertId };
    }

    const [storeResult] = await databasePool.execute(
      'INSERT INTO stores (name, address, latitude, longitude) VALUES (?, ?, ?, ?)',
      ['Milestone 7 Store', 'Test address', 26.9, 75.8]
    );
    const storeId = storeResult.insertId;

    const orderIds = {};
    async function insertOrder(label, status, riderUserId = null) {
      const [result] = await databasePool.execute(
        `INSERT INTO orders (
          order_number, store_id, rider_id, customer_name, customer_address,
          customer_latitude, customer_longitude, amount, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          `M7-${crypto.randomUUID()}`,
          storeId,
          riderUserId,
          `Customer ${label}`,
          'Test delivery address',
          26.91,
          75.79,
          12.5,
          status,
        ]
      );
      const historyStatuses = {
        placed: ['placed'],
        accepted: ['placed', 'accepted'],
        rider_assigned: ['placed', 'accepted', 'rider_assigned'],
        picked_up: ['placed', 'accepted', 'rider_assigned', 'picked_up'],
      }[status];
      let oldStatus = null;
      for (const newStatus of historyStatuses) {
        await databasePool.execute(
          `INSERT INTO order_status_history (
            order_id, old_status, new_status, changed_by
          ) VALUES (?, ?, ?, ?)`,
          [result.insertId, oldStatus, newStatus, adminUserId]
        );
        oldStatus = newStatus;
      }
      orderIds[label] = result.insertId;
    }

    await insertOrder('placed-1', 'placed');
    await insertOrder('placed-2', 'placed');
    await insertOrder('placed-3', 'placed');
    await insertOrder('placed-4', 'placed');
    await insertOrder('accepted', 'accepted');
    await insertOrder('first-assigned', 'rider_assigned', riderIds.first.userId);
    await insertOrder('first-picked-up', 'picked_up', riderIds.first.userId);
    await insertOrder('second-assigned', 'rider_assigned', riderIds.second.userId);

    return {
      databasePool,
      adminUserId,
      password,
      riderIds,
      storeId,
      orderIds,
      users: createUserRepository(databasePool),
      orders: createOrderRepository(databasePool),
      stores: createStoreRepository(databasePool),
      riders: createRiderRepository(databasePool),
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}

async function listen(app) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  return {
    async request(route, { method, body, token } = {}) {
      const response = await fetch(`${baseUrl}${route}`, {
        method: method || (body === undefined ? 'GET' : 'POST'),
        headers: {
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const data = await response.json();
      assert.ok(!JSON.stringify(data).includes('password_hash'));
      assert.ok(!/\$2[aby]\$\d{2}\$/.test(JSON.stringify(data)));
      return { status: response.status, data };
    },
    close: () => new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    }),
  };
}

test('Milestone 7 order, store, and rider APIs use isolated disposable MySQL data', async (t) => {
  const fixture = await createOrderFixture();
  const jwtConfig = validateAuthConfig({
    secret: crypto.randomBytes(48).toString('hex'),
    expiresIn: '8h',
  });
  const app = createApp({
    databasePool: fixture.databasePool,
    users: fixture.users,
    orders: fixture.orders,
    stores: fixture.stores,
    riders: fixture.riders,
    jwtConfig,
  });
  let http;

  try {
    http = await listen(app);
    const credentials = (email) => ({ email, password: fixture.password });
    const adminLogin = await http.request('/api/auth/login', {
      method: 'POST',
      body: credentials('admin@m7.test'),
    });
    const firstRiderLogin = await http.request('/api/auth/login', {
      method: 'POST',
      body: credentials('first-rider@m7.test'),
    });
    const secondRiderLogin = await http.request('/api/auth/login', {
      method: 'POST',
      body: credentials('second-rider@m7.test'),
    });
    assert.equal(adminLogin.status, 200);
    assert.equal(firstRiderLogin.status, 200);
    assert.equal(secondRiderLogin.status, 200);
    const adminToken = adminLogin.data.token;
    const firstRiderToken = firstRiderLogin.data.token;
    const validOrder = () => ({
      store_id: fixture.storeId,
      customer_name: 'API Customer',
      customer_phone: '000-000-0000',
      customer_address: 'API delivery address',
      customer_latitude: 26.9124,
      customer_longitude: 75.7873,
      amount: 499,
      category: 'grocery',
    });
    let createdOrderId;
    let createdOrderNumber;

    await t.test('admin can retrieve all orders', async () => {
      const response = await http.request('/api/orders', { token: adminToken });
      assert.equal(response.status, 200);
      assert.equal(response.data.success, true);
      assert.equal(response.data.data.length, 8);
      assert.equal(response.data.pagination.total, 8);
    });

    await t.test('pagination returns the requested page and metadata', async () => {
      const response = await http.request('/api/orders?page=2&limit=3', { token: adminToken });
      assert.equal(response.status, 200);
      assert.equal(response.data.data.length, 3);
      assert.deepEqual(response.data.pagination, {
        page: 2,
        limit: 3,
        total: 8,
        totalPages: 3,
      });
    });

    await t.test('status filtering returns only matching orders', async () => {
      const response = await http.request('/api/orders?status=placed', { token: adminToken });
      assert.equal(response.status, 200);
      assert.equal(response.data.data.length, 4);
      assert.ok(response.data.data.every((order) => order.status === 'placed'));
    });

    await t.test('invalid pagination and status filters are rejected', async () => {
      for (const query of [
        '?page=0',
        '?page=1000001',
        '?limit=101',
        '?page=1.5',
        '?status=unknown',
        '?status=placed&status=accepted',
      ]) {
        const response = await http.request(`/api/orders${query}`, { token: adminToken });
        assert.equal(response.status, 400, query);
      }
    });

    await t.test('admin can retrieve order details and status history', async () => {
      const response = await http.request(
        `/api/orders/${fixture.orderIds.accepted}`,
        { token: adminToken }
      );
      assert.equal(response.status, 200);
      assert.equal(response.data.data.status, 'accepted');
      assert.deepEqual(
        response.data.data.history.map((entry) => entry.new_status),
        ['placed', 'accepted']
      );
    });

    await t.test('nonexistent order returns 404', async () => {
      const response = await http.request('/api/orders/999999999', { token: adminToken });
      assert.equal(response.status, 404);
      assert.equal(response.data.success, false);
    });

    await t.test('admin can create an order with a unique order number', async () => {
      const response = await http.request('/api/orders', {
        token: adminToken,
        body: validOrder(),
      });
      assert.equal(response.status, 201);
      assert.equal(response.data.data.status, 'placed');
      assert.match(response.data.data.order_number, /^BRM-[0-9a-f-]{36}$/i);
      createdOrderId = response.data.data.id;
      createdOrderNumber = response.data.data.order_number;

      const secondResponse = await http.request('/api/orders', {
        token: adminToken,
        body: validOrder(),
      });
      assert.equal(secondResponse.status, 201);
      assert.notEqual(secondResponse.data.data.order_number, createdOrderNumber);
    });

    await t.test('created order has its initial placed history entry', async () => {
      const response = await http.request(`/api/orders/${createdOrderId}`, {
        token: adminToken,
      });
      assert.equal(response.status, 200);
      assert.equal(response.data.data.order_number, createdOrderNumber);
      assert.equal(response.data.data.history.length, 1);
      assert.equal(response.data.data.history[0].old_status, null);
      assert.equal(response.data.data.history[0].new_status, 'placed');
      assert.equal(Number(response.data.data.history[0].changed_by), fixture.adminUserId);
    });

    await t.test('invalid store ID is rejected', async () => {
      const response = await http.request('/api/orders', {
        token: adminToken,
        body: { ...validOrder(), store_id: 999999 },
      });
      assert.equal(response.status, 400);
    });

    await t.test('invalid customer coordinates are rejected', async () => {
      for (const body of [
        { ...validOrder(), customer_latitude: 90.01 },
        { ...validOrder(), customer_longitude: -180.01 },
      ]) {
        const response = await http.request('/api/orders', { token: adminToken, body });
        assert.equal(response.status, 400);
      }
    });

    await t.test('invalid positive amount values are rejected', async () => {
      for (const amount of [0, -1, 100000000, '1.999', '1e2']) {
        const response = await http.request('/api/orders', {
          token: adminToken,
          body: { ...validOrder(), amount },
        });
        assert.equal(response.status, 400, String(amount));
      }
    });

    await t.test('unsupported order fields are rejected', async () => {
      const response = await http.request('/api/orders', {
        token: adminToken,
        body: { ...validOrder(), rider_id: fixture.riderIds.second.userId },
      });
      assert.equal(response.status, 400);
    });

    await t.test('all protected API endpoints reject unauthenticated requests', async () => {
      const requests = [
        ['/api/orders', 'GET'],
        ['/api/orders', 'POST'],
        [`/api/orders/${fixture.orderIds.accepted}`, 'GET'],
        ['/api/rider/orders', 'GET'],
        ['/api/stores', 'GET'],
        ['/api/riders', 'GET'],
      ];
      for (const [route, method] of requests) {
        const response = await http.request(route, {
          method,
          ...(method === 'POST' ? { body: validOrder() } : {}),
        });
        assert.equal(response.status, 401, `${method} ${route}`);
      }
    });

    await t.test('Rider cannot create orders', async () => {
      const response = await http.request('/api/orders', {
        token: firstRiderToken,
        body: validOrder(),
      });
      assert.equal(response.status, 403);
    });

    await t.test('Rider cannot retrieve the Admin order list', async () => {
      const response = await http.request('/api/orders', { token: firstRiderToken });
      assert.equal(response.status, 403);
    });

    await t.test('Rider list is scoped to the authenticated user despite query parameters', async () => {
      const response = await http.request(
        `/api/rider/orders?riderUserId=${fixture.riderIds.second.userId}&riderId=${fixture.riderIds.second.profileId}`,
        { token: firstRiderToken }
      );
      assert.equal(response.status, 200);
      assert.deepEqual(
        response.data.data.map((order) => Number(order.rider_id)).sort(),
        [fixture.riderIds.first.userId, fixture.riderIds.first.userId]
      );
      assert.equal(response.data.pagination.total, 2);
    });

    await t.test('Rider cannot retrieve another Rider order by its ID', async () => {
      const response = await http.request(
        `/api/orders/${fixture.orderIds['second-assigned']}`,
        { token: firstRiderToken }
      );
      assert.equal(response.status, 404);
    });

    await t.test('Rider ownership uses user ID even when profile ID differs', async () => {
      const firstRiderProfile = firstRiderLogin.data.user.riderProfileId;
      assert.notEqual(fixture.riderIds.first.userId, firstRiderProfile);
      const response = await http.request(
        `/api/orders/${fixture.orderIds['first-assigned']}`,
        { token: firstRiderToken }
      );
      assert.equal(response.status, 200);
      assert.equal(
        Number(response.data.data.rider_user_id),
        fixture.riderIds.first.userId
      );
      assert.equal(
        Number(response.data.data.rider_profile_id),
        fixture.riderIds.first.profileId
      );
    });

    await t.test('admin can retrieve stores', async () => {
      const response = await http.request('/api/stores', { token: adminToken });
      assert.equal(response.status, 200);
      assert.equal(response.data.data.length, 1);
      assert.deepEqual(
        Object.keys(response.data.data[0]).sort(),
        ['address', 'id', 'latitude', 'longitude', 'name']
      );
    });

    await t.test('admin can retrieve riders with distinct IDs and active counts', async () => {
      const response = await http.request('/api/riders', { token: adminToken });
      assert.equal(response.status, 200);
      assert.equal(response.data.data.length, 2);
      const firstRider = response.data.data.find(
        (rider) => Number(rider.user_id) === fixture.riderIds.first.userId
      );
      const secondRider = response.data.data.find(
        (rider) => Number(rider.user_id) === fixture.riderIds.second.userId
      );
      assert.ok(firstRider);
      assert.ok(secondRider);
      assert.notEqual(Number(firstRider.user_id), Number(firstRider.rider_profile_id));
      assert.equal(Number(firstRider.active_order_count), 2);
      assert.equal(Number(secondRider.active_order_count), 1);
      for (const rider of response.data.data) {
        assert.deepEqual(Object.keys(rider).sort(), [
          'active_order_count',
          'current_latitude',
          'current_longitude',
          'is_available',
          'name',
          'rider_profile_id',
          'user_id',
        ]);
      }
    });

    await t.test('Rider cannot access Admin-only stores or riders APIs', async () => {
      for (const route of ['/api/stores', '/api/riders']) {
        const response = await http.request(route, { token: firstRiderToken });
        assert.equal(response.status, 403, route);
      }
    });

    await t.test('failed history insert rolls back order creation', async () => {
      const [[ordersBefore]] = await fixture.databasePool.query(
        'SELECT COUNT(*) AS count FROM orders'
      );
      const [[historyBefore]] = await fixture.databasePool.query(
        'SELECT COUNT(*) AS count FROM order_status_history'
      );
      await fixture.databasePool.query(
        `CREATE TRIGGER fail_initial_order_history
         BEFORE INSERT ON order_status_history
         FOR EACH ROW
         SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'intentional test failure'`
      );
      const response = await http.request('/api/orders', {
        token: adminToken,
        body: validOrder(),
      });
      assert.equal(response.status, 500);
      const [[ordersAfter]] = await fixture.databasePool.query(
        'SELECT COUNT(*) AS count FROM orders'
      );
      const [[historyAfter]] = await fixture.databasePool.query(
        'SELECT COUNT(*) AS count FROM order_status_history'
      );
      assert.equal(Number(ordersAfter.count), Number(ordersBefore.count));
      assert.equal(Number(historyAfter.count), Number(historyBefore.count));
    });
  } finally {
    try {
      if (http) await http.close();
      await fixture.close();
    } finally {
      await pool.end();
    }
  }
});
