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
  };
}

module.exports = { createRiderRepository };
