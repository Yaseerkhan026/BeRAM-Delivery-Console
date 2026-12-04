const express = require('express');
const { authorizeRoles } = require('../middleware/auth');
const {
  validateCreateOrder,
  validateOrderId,
  validateOrderQuery,
} = require('../middleware/validateOrder');
const { createOrderController } = require('../controllers/orderController');

function createOrderRoutes({ authenticate, orders } = {}) {
  const router = express.Router();
  const controller = createOrderController(orders);

  router.get(
    '/orders',
    authenticate,
    authorizeRoles('admin'),
    validateOrderQuery,
    controller.getAllOrders
  );
  router.post(
    '/orders',
    authenticate,
    authorizeRoles('admin'),
    validateCreateOrder,
    controller.createOrder
  );
  router.get(
    '/orders/:id',
    authenticate,
    authorizeRoles('admin', 'rider'),
    validateOrderId,
    controller.getOrderById
  );
  router.get(
    '/rider/orders',
    authenticate,
    authorizeRoles('rider'),
    validateOrderQuery,
    controller.getRiderOrders
  );

  return router;
}

module.exports = { createOrderRoutes };
