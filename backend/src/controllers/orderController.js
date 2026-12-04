
const { createOrderRepository } = require('../models/orderRepository');
const { createOrderLifecycleService } = require('../services/orderLifecycleService');
const { OrderLifecycleError } = require('../services/orderLifecycleError');

function createOrderController(
  orders = createOrderRepository(),
  lifecycleService = createOrderLifecycleService({ orders })
) {
  function handleLifecycleError(error, res, next) {
    if (!(error instanceof OrderLifecycleError)) return next(error);
    return res.status(error.statusCode).json({
      success: false,
      message: error.message,
      code: error.code,
    });
  }

  return {
    async getAllOrders(req, res, next) {
      try {
        const result = await orders.findAll(req.validatedQuery);
        return res.status(200).json({
          success: true,
          data: result.orders,
          pagination: result.pagination,
        });
      } catch (error) {
        return next(error);
      }
    },

    async getOrderById(req, res, next) {
      try {
        const orderId = req.validatedOrderId;
        const riderUserId = req.user.role === 'rider' ? req.user.id : undefined;

        if (req.user.role === 'rider' && !req.user.riderProfileId) {
          return res.status(403).json({
            success: false,
            message: 'Rider profile not found.',
          });
        }

        const order = await orders.findById(orderId, riderUserId);
        if (!order) {
          return res.status(404).json({
            success: false,
            message: 'Order not found.',
          });
        }

        const history = await orders.findHistory(orderId);
        return res.status(200).json({
          success: true,
          data: {
            ...order,
            history,
          },
        });
      } catch (error) {
        return next(error);
      }
    },

    async createOrder(req, res, next) {
      try {
        const orderData = req.validatedOrder;
        const store = await orders.findStoreById(orderData.store_id);

        if (!store) {
          return res.status(400).json({
            success: false,
            message: 'Selected store does not exist.',
          });
        }

        const newOrder = await orders.create(orderData, req.user.id);
        return res.status(201).json({
          success: true,
          message: 'Order created successfully.',
          data: newOrder,
        });
      } catch (error) {
        return next(error);
      }
    },

    async getRiderOrders(req, res, next) {
      try {
        const riderUserId = req.user.id;
        if (!req.user.riderProfileId) {
          return res.status(403).json({
            success: false,
            message: 'Rider profile not found.',
          });
        }

        const result = await orders.findAll({
          ...req.validatedQuery,
          riderUserId,
        });
        return res.status(200).json({
          success: true,
          data: result.orders,
          pagination: result.pagination,
        });
      } catch (error) {
        return next(error);
      }
    },

    async acceptOrder(req, res, next) {
      try {
        const result = await lifecycleService.acceptOrder(
          req.validatedOrderId,
          req.user.id
        );
        return res.status(200).json({
          success: true,
          data: result,
        });
      } catch (error) {
        return handleLifecycleError(error, res, next);
      }
    },

    async cancelOrder(req, res, next) {
      try {
        const order = await lifecycleService.cancelOrder(
          req.validatedOrderId,
          req.user.id
        );
        return res.status(200).json({
          success: true,
          data: order,
        });
      } catch (error) {
        return handleLifecycleError(error, res, next);
      }
    },
  };
}

module.exports = { createOrderController };
