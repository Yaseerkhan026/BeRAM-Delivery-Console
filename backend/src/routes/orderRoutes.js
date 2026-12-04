const express = require('express');
const { authorizeRoles } = require('../middleware/auth');
const {
  validateCreateOrder,
  validateOrderId,
  validateOrderQuery,
} = require('../middleware/validateOrder');
const { createOrderController } = require('../controllers/orderController');

function createOrderRoutes({ authenticate, orders, lifecycleService } = {}) {
  const router = express.Router();
  const controller = createOrderController(orders, lifecycleService);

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
  router.post(
    '/orders/:id/accept',
    authenticate,
    authorizeRoles('admin'),
    validateOrderId,
    controller.acceptOrder
  );
  router.post(
    '/orders/:id/cancel',
    authenticate,
    authorizeRoles('admin'),
    validateOrderId,
    controller.cancelOrder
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
