const { pool } = require('../config/database');

function createRiderRepository(databasePool = pool) {
  return {
    async findAll() {
      const [rows] = await databasePool.execute(
        `SELECT
           u.id AS user_id,
           rp.id AS rider_profile_id,
           u.name,
           rp.is_available,
           rp.current_latitude,
           rp.current_longitude,
           (
             SELECT COUNT(*)
             FROM orders o
             WHERE o.rider_id = u.id
               AND o.status IN (?, ?)
           ) AS active_order_count
         FROM users u
         INNER JOIN rider_profiles rp ON rp.user_id = u.id
         WHERE u.role = 'rider'
         ORDER BY u.name ASC, u.id ASC`,
        ['rider_assigned', 'picked_up']
      );
      return rows;
    },

    async findAssignmentCandidates(connection) {
      const [rows] = await connection.execute(
        `SELECT rp.id AS rider_profile_id, rp.user_id AS rider_user_id
         FROM rider_profiles rp
         INNER JOIN users u ON u.id = rp.user_id
         WHERE u.role = 'rider'
           AND u.is_active = 1
           AND rp.is_available = 1
           AND rp.current_latitude BETWEEN -90 AND 90
           AND rp.current_longitude BETWEEN -180 AND 180
         ORDER BY rp.user_id ASC`
      );
      return rows;
    },

    async lockAssignmentCandidate(connection, candidate) {
      const [rows] = await connection.execute(
        `SELECT
           u.id AS rider_user_id,
           u.name,
           u.role,
           u.is_active,
           rp.id AS rider_profile_id,
           rp.is_available,
           rp.current_latitude,
           rp.current_longitude
         FROM rider_profiles rp
         INNER JOIN users u ON u.id = rp.user_id
         WHERE rp.id = ? AND rp.user_id = ?
         FOR UPDATE`,
        [candidate.rider_profile_id, candidate.rider_user_id]
      );
      return rows[0] || null;
    },

    async countActiveOrders(connection, riderUserId) {
      // Assignment callers hold this rider's profile lock and use READ COMMITTED.
      const [[row]] = await connection.execute(
        `SELECT COUNT(*) AS active_order_count
         FROM orders
         WHERE rider_id = ? AND status IN (?, ?)`,
        [riderUserId, 'rider_assigned', 'picked_up']
      );
      return Number(row.active_order_count);
    },
  };
}

module.exports = { createRiderRepository };
