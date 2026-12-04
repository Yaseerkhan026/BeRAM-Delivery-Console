const express = require('express');
const { authorizeRoles } = require('../middleware/auth');
const { createRiderController } = require('../controllers/riderController');

function createRiderRoutes({ authenticate, riders } = {}) {
  const router = express.Router();
  const controller = createRiderController(riders);

  router.get(
    '/riders',
    authenticate,
    authorizeRoles('admin'),
    controller.getAllRiders
  );

  return router;
}

module.exports = { createRiderRoutes };
