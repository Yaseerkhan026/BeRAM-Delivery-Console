const { pool } = require('../config/database');

function createStoreRepository(databasePool = pool) {
  return {
    async findAll() {
      const [rows] = await databasePool.execute(
        `SELECT id, name, address, latitude, longitude
         FROM stores
         ORDER BY name ASC, id ASC`
      );
      return rows;
    },
  };
}

module.exports = { createStoreRepository };
