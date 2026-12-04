const { pool } = require('../config/database');
const { randomUUID } = require('node:crypto');

const ORDER_SELECT = `
    SELECT
        o.*,
        s.name AS store_name,
        s.address AS store_address,
        s.latitude AS store_latitude,
        s.longitude AS store_longitude,
        u.name AS rider_name,
        o.rider_id AS rider_user_id,
        rp.id AS rider_profile_id
    FROM orders o
    INNER JOIN stores s ON o.store_id = s.id
    LEFT JOIN users u ON o.rider_id = u.id
    LEFT JOIN rider_profiles rp ON rp.user_id = o.rider_id
`;

function createOrderRepository(databasePool = pool) {
  return {
    async findAll({ status, riderUserId, page = 1, limit = 20 } = {}) {
      const conditions = [];
      const params = [];

      if (status !== undefined) {
        conditions.push('o.status = ?');
        params.push(status);
      }

      if (riderUserId !== undefined) {
        conditions.push('o.rider_id = ?');
        params.push(riderUserId);
      }

      const whereClause = conditions.length ? ` WHERE ${conditions.join(' AND ')}` : '';
      const offset = (page - 1) * limit;
      const [countRows] = await databasePool.execute(
        `SELECT COUNT(*) AS total FROM orders o${whereClause}`,
        params
      );
      const [rows] = await databasePool.execute(
        `${ORDER_SELECT}${whereClause}
         ORDER BY o.created_at DESC, o.id DESC
         LIMIT ? OFFSET ?`,
        [...params, limit, offset]
      );
      const total = Number(countRows[0].total);

      return {
        orders: rows,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        },
      };
    },

    async findById(id, riderUserId) {
      let query = `${ORDER_SELECT} WHERE o.id = ?`;
      const params = [id];

      if (riderUserId !== undefined) {
        query += ' AND o.rider_id = ?';
        params.push(riderUserId);
      }

      const [rows] = await databasePool.execute(query, params);
      return rows[0] || null;
    },

    async findStoreById(storeId) {
      const [rows] = await databasePool.execute(
        'SELECT id, name FROM stores WHERE id = ?',
        [storeId]
      );
      return rows[0] || null;
    },

    async create(order, changedByUserId) {
      const connection = await databasePool.getConnection();

      try {
        await connection.beginTransaction();
        const orderNumber = `BRM-${randomUUID()}`;
        const [result] = await connection.execute(
          `INSERT INTO orders (
            order_number,
            store_id,
            customer_name,
            customer_phone,
            customer_address,
            customer_latitude,
            customer_longitude,
            amount,
            category,
            status
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            orderNumber,
            order.store_id,
            order.customer_name,
            order.customer_phone ?? null,
            order.customer_address,
            order.customer_latitude,
            order.customer_longitude,
            order.amount,
            order.category ?? null,
            'placed',
          ]
        );

        const orderId = result.insertId;
        await connection.execute(
          `INSERT INTO order_status_history (
            order_id,
            old_status,
            new_status,
            changed_by
          ) VALUES (?, ?, ?, ?)`,
          [orderId, null, 'placed', changedByUserId]
        );

        const [rows] = await connection.execute(
          `${ORDER_SELECT} WHERE o.id = ?`,
          [orderId]
        );
        await connection.commit();
        return rows[0];
      } catch (error) {
        await connection.rollback();
        throw error;
      } finally {
        connection.release();
      }
    },

    async findHistory(orderId) {
      const [rows] = await databasePool.execute(
        `SELECT
          h.id,
          h.order_id,
          h.old_status,
          h.new_status,
          h.changed_by,
          h.created_at,
          u.name AS changed_by_name
         FROM order_status_history h
         LEFT JOIN users u ON h.changed_by = u.id
         WHERE h.order_id = ?
         ORDER BY h.created_at ASC, h.id ASC`,
        [orderId]
      );
      return rows;
    },
  };
}

module.exports = { createOrderRepository };
