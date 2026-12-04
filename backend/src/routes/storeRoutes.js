const express = require('express');
const { authorizeRoles } = require('../middleware/auth');
const { createStoreController } = require('../controllers/storeController');

function createStoreRoutes({ authenticate, stores } = {}) {
  const router = express.Router();
  const controller = createStoreController(stores);

  router.get(
    '/stores',
    authenticate,
    authorizeRoles('admin'),
    controller.getAllStores
  );

  return router;
}

module.exports = { createStoreRoutes };
