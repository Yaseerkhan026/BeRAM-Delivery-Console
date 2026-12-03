const { pool } = require('../config/database');

function createUserRepository(databasePool = pool) {
  return {
    async findByEmail(email) {
      const [rows] = await databasePool.execute(
        'SELECT id, name, email, role, is_active, password_hash FROM users WHERE email = ? LIMIT 1', [email]
      );
      return rows[0] || null;
    },
    async findById(id) {
      const [rows] = await databasePool.execute(
        'SELECT id, name, email, role, is_active FROM users WHERE id = ? LIMIT 1', [id]
      );
      return rows[0] || null;
    },
    async findRiderProfile(userId) {
      const [rows] = await databasePool.execute('SELECT id, user_id FROM rider_profiles WHERE user_id = ? LIMIT 1', [userId]);
      return rows[0] || null;
    },
    async toSafeUser(user) {
      const safe = { id: user.id, name: user.name, email: user.email, role: user.role };
      if (user.role === 'rider') safe.riderProfileId = (await this.findRiderProfile(user.id))?.id || null;
      return safe;
    },
  };
}

module.exports = { createUserRepository };
