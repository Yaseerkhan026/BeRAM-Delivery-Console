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
const { createRiderRepository } = require('../src/models/riderRepository');
const { createStoreRepository } = require('../src/models/storeRepository');
const { createOrderLifecycleService } = require('../src/services/orderLifecycleService');
const { validateAuthConfig } = require('../src/config/auth');
const { createApp } = require('../src/server');

const RIDER_LABELS = [
  'nearest',
  'farther',
  'capacity',
  'one-active',
  'unavailable',
  'inactive',
  'tie-low',
  'tie-high',
];

async function createLifecycleFixture() {
  const databaseName = `beram_m8_test_${crypto.randomBytes(10).toString('hex')}`;
  assert.match(databaseName, /^beram_m8_test_[a-f0-9]{20}$/);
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
      ['Milestone 8 Admin', 'admin@m8.test', passwordHash, 'admin']
    );
    const adminUserId = adminResult.insertId;
    const riders = {};

    for (const [index, label] of RIDER_LABELS.entries()) {
      const email = `${label}@m8.test`;
      const [userResult] = await databasePool.execute(
        'INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)',
        [`Rider ${label}`, email, passwordHash, 'rider']
      );
      const userId = userResult.insertId;
      const [profileResult] = await databasePool.execute(
        `INSERT INTO rider_profiles (
          user_id, current_latitude, current_longitude, is_available
        ) VALUES (?, ?, ?, ?)`,
        [userId, 26.9, 75.8, 0]
      );
      riders[label] = {
        userId,
        profileId: profileResult.insertId,
        email,
        index,
      };
    }

    const [storeResult] = await databasePool.execute(
      'INSERT INTO stores (name, address, latitude, longitude) VALUES (?, ?, ?, ?)',
      ['Milestone 8 Store', 'Lifecycle test address', 26.9, 75.8]
    );
    const storeId = storeResult.insertId;
    const users = createUserRepository(databasePool);
    const orders = createOrderRepository(databasePool);
    const riderRepository = createRiderRepository(databasePool);
    const stores = createStoreRepository(databasePool);
    const lifecycle = createOrderLifecycleService({
      databasePool,
      orders,
      riders: riderRepository,
    });

    async function resetData() {
      await databasePool.execute('DELETE FROM orders');
      await databasePool.execute(
        'UPDATE users SET is_active = 1 WHERE role = ?',
        ['rider']
      );
      await databasePool.execute(
        `UPDATE rider_profiles
         SET is_available = 0, current_latitude = 26.9, current_longitude = 75.8`
      );
    }

    async function setRider(label, {
      active = true,
      available = true,
      latitude = 26.9,
      longitude = 75.8,
    } = {}) {
      const rider = riders[label];
      await databasePool.execute(
        'UPDATE users SET is_active = ? WHERE id = ?',
        [active ? 1 : 0, rider.userId]
      );
      await databasePool.execute(
        `UPDATE rider_profiles
         SET is_available = ?, current_latitude = ?, current_longitude = ?
         WHERE user_id = ?`,
        [available ? 1 : 0, latitude, longitude, rider.userId]
      );
    }

    async function insertOrder({
      status = 'placed',
      riderUserId = null,
      ageSeconds = 0,
    } = {}) {
      const statusSteps = {
        placed: ['placed'],
        accepted: ['placed', 'accepted'],
        rider_assigned: ['placed', 'accepted', 'rider_assigned'],
        picked_up: ['placed', 'accepted', 'rider_assigned', 'picked_up'],
        delivered: ['placed', 'accepted', 'rider_assigned', 'picked_up', 'delivered'],
        cancelled: ['placed', 'cancelled'],
      }[status];
      assert.ok(statusSteps, `Unsupported fixture status ${status}`);
      const eventOffset = statusSteps.length - 1;
      const createdAt = new Date(
        Math.floor((Date.now() - (ageSeconds + eventOffset) * 1000) / 1000) * 1000
      );
      const eventTimes = statusSteps.map(
        (_step, index) => new Date(createdAt.getTime() + index * 1000)
      );
      const timeFor = (event) => {
        const index = statusSteps.indexOf(event);
        return index < 0 ? null : eventTimes[index];
      };
      const [result] = await databasePool.execute(
        `INSERT INTO orders (
          order_number, store_id, rider_id, customer_name, customer_address,
          customer_latitude, customer_longitude, amount, status,
          accepted_at, rider_assigned_at, picked_up_at, delivered_at,
          cancelled_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          `M8-${crypto.randomUUID()}`,
          storeId,
          riderUserId,
          'Lifecycle test customer',
          'Lifecycle test delivery address',
          26.91,
          75.79,
          10,
          status,
          timeFor('accepted'),
          timeFor('rider_assigned'),
          timeFor('picked_up'),
          timeFor('delivered'),
          timeFor('cancelled'),
          createdAt,
        ]
      );

      let oldStatus = null;
      for (let index = 0; index < statusSteps.length; index += 1) {
        const newStatus = statusSteps[index];
        await databasePool.execute(
          `INSERT INTO order_status_history (
            order_id, old_status, new_status, changed_by, created_at
          ) VALUES (?, ?, ?, ?, ?)`,
          [result.insertId, oldStatus, newStatus, adminUserId, eventTimes[index]]
        );
        oldStatus = newStatus;
      }
      return result.insertId;
    }

    return {
      databaseName,
      databasePool,
      adminUserId,
      password,
      riders,
      storeId,
      users,
      orders,
      riderRepository,
      stores,
      lifecycle,
      resetData,
      setRider,
      insertOrder,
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
      return { status: response.status, data: await response.json() };
    },
    close: () => new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    }),
  };
}

test('Milestone 8 lifecycle and rider assignment integration', async (t) => {
  const fixture = await createLifecycleFixture();
  const jwtConfig = validateAuthConfig({
    secret: crypto.randomBytes(48).toString('hex'),
    expiresIn: '8h',
  });
  const app = createApp({
    databasePool: fixture.databasePool,
    users: fixture.users,
    orders: fixture.orders,
    riders: fixture.riderRepository,
    stores: fixture.stores,
    lifecycleService: fixture.lifecycle,
    jwtConfig,
  });
  let http;

  try {
    http = await listen(app);
    const credentials = (email) => ({ email, password: fixture.password });
    const adminLogin = await http.request('/api/auth/login', {
      method: 'POST',
      body: credentials('admin@m8.test'),
    });
    const riderLogin = await http.request('/api/auth/login', {
      method: 'POST',
      body: credentials(fixture.riders.nearest.email),
    });
    assert.equal(adminLogin.status, 200);
    assert.equal(riderLogin.status, 200);
    const adminToken = adminLogin.data.token;
    const riderToken = riderLogin.data.token;
    const lifecycleAction = (orderId, action, token) => http.request(
      `/api/orders/${orderId}/${action}`,
      { method: 'POST', token }
    );

    await t.test('Admin can accept a placed order', async () => {
      await fixture.resetData();
      await fixture.setRider('nearest', { available: true, latitude: 26.901 });
      const orderId = await fixture.insertOrder();
      const response = await lifecycleAction(orderId, 'accept', adminToken);
      assert.equal(response.status, 200, JSON.stringify(response.data));
      assert.equal(response.data.data.order.status, 'rider_assigned');
      assert.equal(response.data.data.assignment.assigned, true);
    });

    await t.test('acceptance timestamp and history are recorded', async () => {
      await fixture.resetData();
      const orderId = await fixture.insertOrder();
      const response = await lifecycleAction(orderId, 'accept', adminToken);
      assert.equal(response.status, 200);
      assert.equal(response.data.data.order.status, 'accepted');
      assert.ok(response.data.data.order.accepted_at);
      const detail = await http.request(`/api/orders/${orderId}`, {
        token: adminToken,
      });
      assert.deepEqual(
        detail.data.data.history.map((entry) => entry.new_status),
        ['placed', 'accepted']
      );
      assert.equal(Number(detail.data.data.history[1].changed_by), fixture.adminUserId);
      assert.equal(
        new Date(detail.data.data.history[1].created_at).getTime(),
        new Date(detail.data.data.accepted_at).getTime()
      );
    });

    await t.test('nearest eligible rider is selected by distance to the store', async () => {
      await fixture.resetData();
      await fixture.setRider('nearest', { available: true, latitude: 26.901 });
      await fixture.setRider('farther', { available: true, latitude: 27.2 });
      const orderId = await fixture.insertOrder();
      const response = await lifecycleAction(orderId, 'accept', adminToken);
      assert.equal(response.status, 200);
      assert.equal(
        Number(response.data.data.assignment.rider_user_id),
        fixture.riders.nearest.userId
      );
      assert.ok(response.data.data.assignment.distance_km < 1);
    });

    await t.test('rider assignment timestamp and history are recorded', async () => {
      await fixture.resetData();
      await fixture.setRider('nearest', { available: true, latitude: 26.901 });
      const orderId = await fixture.insertOrder();
      const response = await lifecycleAction(orderId, 'accept', adminToken);
      assert.equal(response.status, 200);
      assert.ok(response.data.data.order.rider_assigned_at);
      const detail = await http.request(`/api/orders/${orderId}`, {
        token: adminToken,
      });
      assert.deepEqual(
        detail.data.data.history.map((entry) => entry.new_status),
        ['placed', 'accepted', 'rider_assigned']
      );
      assert.equal(Number(detail.data.data.history[2].changed_by), fixture.adminUserId);
      assert.equal(
        new Date(detail.data.data.history[2].created_at).getTime(),
        new Date(detail.data.data.rider_assigned_at).getTime()
      );
    });

    await t.test('orders.rider_id and assignment results use rider user IDs', async () => {
      await fixture.resetData();
      await fixture.setRider('nearest', { available: true, latitude: 26.901 });
      const orderId = await fixture.insertOrder();
      const response = await lifecycleAction(orderId, 'accept', adminToken);
      const assignment = response.data.data.assignment;
      assert.equal(response.status, 200);
      assert.equal(Number(assignment.rider_user_id), fixture.riders.nearest.userId);
      assert.equal(Number(assignment.rider_profile_id), fixture.riders.nearest.profileId);
      assert.notEqual(Number(assignment.rider_user_id), Number(assignment.rider_profile_id));
      assert.equal(Number(response.data.data.order.rider_id), fixture.riders.nearest.userId);
    });

    await t.test('rider at capacity is skipped and rider with one active order remains eligible', async () => {
      await fixture.resetData();
      await fixture.setRider('capacity', { available: true });
      await fixture.setRider('one-active', { available: true, latitude: 26.901 });
      await fixture.insertOrder({ status: 'rider_assigned', riderUserId: fixture.riders.capacity.userId });
      await fixture.insertOrder({ status: 'picked_up', riderUserId: fixture.riders.capacity.userId });
      await fixture.insertOrder({ status: 'rider_assigned', riderUserId: fixture.riders['one-active'].userId });
      const orderId = await fixture.insertOrder();
      const response = await lifecycleAction(orderId, 'accept', adminToken);
      assert.equal(response.status, 200);
      assert.equal(
        Number(response.data.data.assignment.rider_user_id),
        fixture.riders['one-active'].userId
      );
      const [[fullRider]] = await fixture.databasePool.execute(
        'SELECT is_available FROM rider_profiles WHERE user_id = ?',
        [fixture.riders.capacity.userId]
      );
      assert.equal(Number(fullRider.is_available), 1);
    });

    await t.test('unavailable rider is excluded', async () => {
      await fixture.resetData();
      await fixture.setRider('unavailable', { available: false });
      const orderId = await fixture.insertOrder();
      const response = await lifecycleAction(orderId, 'accept', adminToken);
      assert.equal(response.status, 200);
      assert.equal(response.data.data.order.status, 'accepted');
      assert.deepEqual(response.data.data.assignment, {
        assigned: false,
        rider_user_id: null,
        reason: 'no_eligible_rider',
      });
    });

    await t.test('inactive rider is excluded', async () => {
      await fixture.resetData();
      await fixture.setRider('inactive', { active: false, available: true });
      const orderId = await fixture.insertOrder();
      const response = await lifecycleAction(orderId, 'accept', adminToken);
      assert.equal(response.status, 200);
      assert.equal(response.data.data.order.status, 'accepted');
      assert.equal(response.data.data.assignment.assigned, false);
    });

    await t.test('delivered and cancelled orders do not count toward active capacity', async () => {
      await fixture.resetData();
      await fixture.setRider('capacity', { available: true });
      await fixture.insertOrder({ status: 'delivered', riderUserId: fixture.riders.capacity.userId });
      await fixture.insertOrder({ status: 'cancelled' });
      const orderId = await fixture.insertOrder();
      const response = await lifecycleAction(orderId, 'accept', adminToken);
      assert.equal(response.status, 200);
      assert.equal(response.data.data.assignment.assigned, true);
      assert.equal(
        Number(response.data.data.assignment.rider_user_id),
        fixture.riders.capacity.userId
      );
    });

    await t.test('no eligible rider leaves order accepted without an assignment', async () => {
      await fixture.resetData();
      const orderId = await fixture.insertOrder();
      const response = await lifecycleAction(orderId, 'accept', adminToken);
      assert.equal(response.status, 200);
      assert.equal(response.data.data.order.status, 'accepted');
      assert.equal(response.data.data.order.rider_id, null);
      assert.equal(response.data.data.assignment.assigned, false);
    });

    await t.test('accepted order can be retried for assignment through the service', async () => {
      await fixture.resetData();
      const orderId = await fixture.insertOrder({ status: 'accepted' });
      await fixture.setRider('nearest', { available: true, latitude: 26.901 });
      const result = await fixture.lifecycle.retryAcceptedOrder(orderId);
      assert.equal(result.order.status, 'rider_assigned');
      assert.equal(result.assignment.assigned, true);
      assert.equal(Number(result.order.rider_id), fixture.riders.nearest.userId);
    });

    await t.test('equal distances are resolved by ascending rider user ID', async () => {
      await fixture.resetData();
      await fixture.setRider('tie-low', { available: true, latitude: 26.901, longitude: 75.801 });
      await fixture.setRider('tie-high', { available: true, latitude: 26.901, longitude: 75.801 });
      const orderId = await fixture.insertOrder();
      const response = await lifecycleAction(orderId, 'accept', adminToken);
      assert.equal(response.status, 200);
      assert.equal(
        Number(response.data.data.assignment.rider_user_id),
        Math.min(fixture.riders['tie-low'].userId, fixture.riders['tie-high'].userId)
      );
    });

    await t.test('Haversine distance returns a known equatorial distance', () => {
      const { haversineDistanceKm } = require('../src/services/riderAssignmentService');
      const distance = haversineDistanceKm(0, 0, 0, 1);
      assert.ok(Math.abs(distance - 111.195) < 0.01);
    });

    await t.test('invalid status transitions are rejected', async () => {
      await fixture.resetData();
      const orderId = await fixture.insertOrder();
      await assert.rejects(
        fixture.lifecycle.markPickedUp(orderId),
        (error) => error.statusCode === 409 && error.code === 'INVALID_ORDER_TRANSITION'
      );
      await assert.rejects(
        fixture.lifecycle.markDelivered(orderId),
        (error) => error.statusCode === 409 && error.code === 'INVALID_ORDER_TRANSITION'
      );
    });

    await t.test('duplicate acceptance is rejected without duplicate history', async () => {
      await fixture.resetData();
      const orderId = await fixture.insertOrder();
      const first = await lifecycleAction(orderId, 'accept', adminToken);
      const duplicate = await lifecycleAction(orderId, 'accept', adminToken);
      assert.equal(first.status, 200);
      assert.equal(duplicate.status, 409);
      const [[count]] = await fixture.databasePool.execute(
        'SELECT COUNT(*) AS count FROM order_status_history WHERE order_id = ?',
        [orderId]
      );
      assert.equal(Number(count.count), 2);
    });

    await t.test('expired placed orders cannot be accepted', async () => {
      await fixture.resetData();
      const orderId = await fixture.insertOrder({ ageSeconds: 180 });
      const response = await lifecycleAction(orderId, 'accept', adminToken);
      assert.equal(response.status, 409);
      assert.equal(response.data.code, 'ORDER_ACCEPTANCE_EXPIRED');
      const [[order]] = await fixture.databasePool.execute(
        'SELECT status, accepted_at FROM orders WHERE id = ?',
        [orderId]
      );
      assert.equal(order.status, 'placed');
      assert.equal(order.accepted_at, null);
    });

    await t.test('placed orders can be cancelled', async () => {
      await fixture.resetData();
      const orderId = await fixture.insertOrder();
      const response = await lifecycleAction(orderId, 'cancel', adminToken);
      assert.equal(response.status, 200);
      assert.equal(response.data.data.status, 'cancelled');
      assert.ok(response.data.data.cancelled_at);
    });

    await t.test('accepted orders can be cancelled', async () => {
      await fixture.resetData();
      const orderId = await fixture.insertOrder({ status: 'accepted' });
      const response = await lifecycleAction(orderId, 'cancel', adminToken);
      assert.equal(response.status, 200);
      assert.equal(response.data.data.status, 'cancelled');
      const detail = await http.request(`/api/orders/${orderId}`, {
        token: adminToken,
      });
      assert.deepEqual(
        detail.data.data.history.map((entry) => entry.new_status),
        ['placed', 'accepted', 'cancelled']
      );
    });

    await t.test('rider_assigned and picked_up orders cannot be cancelled', async () => {
      for (const status of ['rider_assigned', 'picked_up']) {
        await fixture.resetData();
        const orderId = await fixture.insertOrder({
          status,
          riderUserId: fixture.riders.nearest.userId,
        });
        const response = await lifecycleAction(orderId, 'cancel', adminToken);
        assert.equal(response.status, 409, status);
        const [[order]] = await fixture.databasePool.execute(
          'SELECT status, cancelled_at FROM orders WHERE id = ?',
          [orderId]
        );
        assert.equal(order.status, status);
        assert.equal(order.cancelled_at, null);
      }
    });

    await t.test('delivered and cancelled orders remain terminal', async () => {
      for (const status of ['delivered', 'cancelled']) {
        await fixture.resetData();
        const orderId = await fixture.insertOrder({
          status,
          riderUserId: status === 'delivered' ? fixture.riders.nearest.userId : null,
        });
        const accept = await lifecycleAction(orderId, 'accept', adminToken);
        const cancel = await lifecycleAction(orderId, 'cancel', adminToken);
        assert.equal(accept.status, 409, `${status} accept`);
        assert.equal(cancel.status, 409, `${status} cancel`);
        const [[order]] = await fixture.databasePool.execute(
          'SELECT status FROM orders WHERE id = ?',
          [orderId]
        );
        assert.equal(order.status, status);
      }
    });

    await t.test('unauthenticated acceptance and cancellation return 401', async () => {
      const orderId = await fixture.insertOrder();
      for (const action of ['accept', 'cancel']) {
        const response = await lifecycleAction(orderId, action);
        assert.equal(response.status, 401, action);
      }
    });

    await t.test('Riders cannot accept or cancel orders', async () => {
      await fixture.resetData();
      const orderId = await fixture.insertOrder();
      for (const action of ['accept', 'cancel']) {
        const response = await lifecycleAction(orderId, action, riderToken);
        assert.equal(response.status, 403, action);
      }
    });

    await t.test('invalid and nonexistent order IDs return 400 and 404', async () => {
      const invalid = await lifecycleAction('not-an-id', 'accept', adminToken);
      const nonexistent = await lifecycleAction(999999999, 'accept', adminToken);
      assert.equal(invalid.status, 400);
      assert.equal(nonexistent.status, 404);
    });

    await t.test('concurrent acceptance requests never exceed rider capacity', async () => {
      await fixture.resetData();
      await fixture.setRider('nearest', { available: true, latitude: 26.901 });
      const orderIds = await Promise.all([
        fixture.insertOrder(),
        fixture.insertOrder(),
        fixture.insertOrder(),
      ]);
      const responses = await Promise.all(orderIds.map((id) =>
        lifecycleAction(id, 'accept', adminToken)
      ));
      assert.ok(responses.every((response) => response.status === 200));
      const [[active]] = await fixture.databasePool.execute(
        `SELECT COUNT(*) AS count
         FROM orders
         WHERE rider_id = ? AND status IN ('rider_assigned', 'picked_up')`,
        [fixture.riders.nearest.userId]
      );
      assert.equal(Number(active.count), 2);
      const [[accepted]] = await fixture.databasePool.execute(
        `SELECT COUNT(*) AS count
         FROM orders
         WHERE id IN (?, ?, ?) AND status = 'accepted' AND rider_id IS NULL`,
        orderIds
      );
      assert.equal(Number(accepted.count), 1);
    });

    await t.test('concurrent acceptance cannot assign one order twice', async () => {
      await fixture.resetData();
      await fixture.setRider('nearest', { available: true, latitude: 26.901 });
      const orderId = await fixture.insertOrder();
      const responses = await Promise.all([
        lifecycleAction(orderId, 'accept', adminToken),
        lifecycleAction(orderId, 'accept', adminToken),
      ]);
      assert.deepEqual(responses.map((response) => response.status).sort(), [200, 409]);
      const [[history]] = await fixture.databasePool.execute(
        'SELECT COUNT(*) AS count FROM order_status_history WHERE order_id = ?',
        [orderId]
      );
      const [[order]] = await fixture.databasePool.execute(
        'SELECT status, rider_id FROM orders WHERE id = ?',
        [orderId]
      );
      assert.equal(Number(history.count), 3);
      assert.equal(order.status, 'rider_assigned');
      assert.equal(Number(order.rider_id), fixture.riders.nearest.userId);
    });

    await t.test('concurrent acceptance and cancellation leave a consistent terminal outcome', async () => {
      await fixture.resetData();
      const orderId = await fixture.insertOrder();
      const [accept, cancel] = await Promise.all([
        lifecycleAction(orderId, 'accept', adminToken),
        lifecycleAction(orderId, 'cancel', adminToken),
      ]);
      assert.ok([200, 409].includes(accept.status));
      assert.ok([200, 409].includes(cancel.status));
      const [[order]] = await fixture.databasePool.execute(
        'SELECT status, rider_id, accepted_at, cancelled_at FROM orders WHERE id = ?',
        [orderId]
      );
      assert.equal(order.status, 'cancelled');
      assert.equal(order.rider_id, null);
      assert.ok(order.cancelled_at);
      const [history] = await fixture.databasePool.execute(
        `SELECT old_status, new_status
         FROM order_status_history
         WHERE order_id = ?
         ORDER BY id`,
        [orderId]
      );
      assert.deepEqual(
        history.map((entry) => [entry.old_status, entry.new_status]),
        accept.status === 200
          ? [[null, 'placed'], ['placed', 'accepted'], ['accepted', 'cancelled']]
          : [[null, 'placed'], ['placed', 'cancelled']]
      );
    });

    await t.test('assignment history failure rolls back acceptance and assignment', async () => {
      await fixture.resetData();
      await fixture.setRider('nearest', { available: true, latitude: 26.901 });
      const orderId = await fixture.insertOrder();
      await fixture.databasePool.query(
        `CREATE TRIGGER fail_assignment_history
         BEFORE INSERT ON order_status_history
         FOR EACH ROW
         BEGIN
           IF NEW.new_status = 'rider_assigned' THEN
             SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'intentional lifecycle failure';
           END IF;
         END`
      );
      try {
        const response = await lifecycleAction(orderId, 'accept', adminToken);
        assert.equal(response.status, 500);
        const [[order]] = await fixture.databasePool.execute(
          'SELECT status, rider_id, accepted_at, rider_assigned_at FROM orders WHERE id = ?',
          [orderId]
        );
        const [[history]] = await fixture.databasePool.execute(
          'SELECT COUNT(*) AS count FROM order_status_history WHERE order_id = ?',
          [orderId]
        );
        assert.equal(order.status, 'placed');
        assert.equal(order.rider_id, null);
        assert.equal(order.accepted_at, null);
        assert.equal(order.rider_assigned_at, null);
        assert.equal(Number(history.count), 1);
      } finally {
        await fixture.databasePool.query('DROP TRIGGER fail_assignment_history');
      }
    });

    await t.test('internal pickup and delivery transitions follow the lifecycle', async () => {
      await fixture.resetData();
      await fixture.setRider('nearest', { available: true, latitude: 26.901 });
      const orderId = await fixture.insertOrder();
      const accepted = await fixture.lifecycle.acceptOrder(orderId, fixture.adminUserId);
      assert.equal(accepted.order.status, 'rider_assigned');
      const pickedUp = await fixture.lifecycle.markPickedUp(orderId);
      assert.equal(pickedUp.status, 'picked_up');
      assert.ok(pickedUp.picked_up_at);
      const delivered = await fixture.lifecycle.markDelivered(orderId);
      assert.equal(delivered.status, 'delivered');
      assert.ok(delivered.delivered_at);
      const detail = await http.request(`/api/orders/${orderId}`, { token: adminToken });
      assert.deepEqual(
        detail.data.data.history.map((entry) => entry.new_status),
        ['placed', 'accepted', 'rider_assigned', 'picked_up', 'delivered']
      );
      const [[profile]] = await fixture.databasePool.execute(
        'SELECT is_available FROM rider_profiles WHERE user_id = ?',
        [fixture.riders.nearest.userId]
      );
      assert.equal(Number(profile.is_available), 1);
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
