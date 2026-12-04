const { pool } = require('../config/database');
const { createOrderRepository } = require('../models/orderRepository');
const { createRiderRepository } = require('../models/riderRepository');
const { createRiderAssignmentService } = require('./riderAssignmentService');
const { OrderLifecycleError } = require('./orderLifecycleError');

const VALID_TRANSITIONS = {
  placed: new Set(['accepted', 'cancelled']),
  accepted: new Set(['rider_assigned', 'cancelled']),
  rider_assigned: new Set(['picked_up']),
  picked_up: new Set(['delivered']),
  delivered: new Set(),
  cancelled: new Set(),
};

function invalidTransition(fromStatus, toStatus) {
  return new OrderLifecycleError(
    `Cannot transition order from '${fromStatus}' to '${toStatus}'.`,
    409,
    'INVALID_ORDER_TRANSITION'
  );
}

function createOrderLifecycleService({
  databasePool = pool,
  orders = createOrderRepository(databasePool),
  riders = createRiderRepository(databasePool),
  assignmentService = createRiderAssignmentService({ orders, riders }),
} = {}) {
  async function withTransaction(operation) {
    const connection = await databasePool.getConnection();
    let transactionStarted = false;

    try {
      await connection.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
      await connection.beginTransaction();
      transactionStarted = true;
      const result = await operation(connection);
      await connection.commit();
      transactionStarted = false;
      return result;
    } catch (error) {
      if (transactionStarted) {
        try {
          await connection.rollback();
        } catch (rollbackError) {
          error.rollbackError = rollbackError;
        }
      }
      throw error;
    } finally {
      connection.release();
    }
  }

  async function lockOrder(connection, orderId) {
    const order = await orders.findLifecycleOrderForUpdate(connection, orderId);
    if (!order) {
      throw new OrderLifecycleError('Order not found.', 404, 'ORDER_NOT_FOUND');
    }
    return order;
  }

  async function changeStatus(connection, order, toStatus, changedByUserId = null) {
    if (!VALID_TRANSITIONS[order.status]?.has(toStatus)) {
      throw invalidTransition(order.status, toStatus);
    }
    const transitioned = await orders.transitionStatus(connection, {
      orderId: order.id,
      fromStatus: order.status,
      toStatus,
      changedByUserId,
    });
    if (!transitioned) throw invalidTransition(order.status, toStatus);
    order.status = toStatus;
  }

  async function readUpdatedOrder(connection, orderId) {
    const order = await orders.findByIdInTransaction(connection, orderId);
    if (!order) throw new Error('Updated order could not be reloaded.');
    return order;
  }

  async function acceptOrder(orderId, changedByUserId) {
    return withTransaction(async (connection) => {
      const order = await lockOrder(connection, orderId);
      if (!VALID_TRANSITIONS[order.status]?.has('accepted')) {
        throw invalidTransition(order.status, 'accepted');
      }
      if (Number(order.acceptance_expired) === 1) {
        throw new OrderLifecycleError(
          'Placed order has expired and cannot be accepted.',
          409,
          'ORDER_ACCEPTANCE_EXPIRED'
        );
      }

      await changeStatus(connection, order, 'accepted', changedByUserId);
      const assignment = await assignmentService.assignAcceptedOrder(
        connection,
        order,
        changedByUserId
      );
      return {
        order: await readUpdatedOrder(connection, orderId),
        assignment,
      };
    });
  }

  async function retryAcceptedOrder(orderId, changedByUserId = null) {
    return withTransaction(async (connection) => {
      const order = await lockOrder(connection, orderId);
      if (order.status !== 'accepted' || order.rider_id !== null) {
        throw invalidTransition(order.status, 'rider_assigned');
      }
      const assignment = await assignmentService.assignAcceptedOrder(
        connection,
        order,
        changedByUserId
      );
      return {
        order: await readUpdatedOrder(connection, orderId),
        assignment,
      };
    });
  }

  async function cancelOrder(orderId, changedByUserId) {
    return withTransaction(async (connection) => {
      const order = await lockOrder(connection, orderId);
      if (!VALID_TRANSITIONS[order.status]?.has('cancelled')) {
        throw invalidTransition(order.status, 'cancelled');
      }
      await changeStatus(connection, order, 'cancelled', changedByUserId);
      return readUpdatedOrder(connection, orderId);
    });
  }

  async function markPickedUp(orderId, changedByUserId = null) {
    return withTransaction(async (connection) => {
      const order = await lockOrder(connection, orderId);
      if (order.status !== 'rider_assigned' || order.rider_id === null) {
        throw invalidTransition(order.status, 'picked_up');
      }
      await changeStatus(connection, order, 'picked_up', changedByUserId);
      return readUpdatedOrder(connection, orderId);
    });
  }

  async function markDelivered(orderId, changedByUserId = null) {
    return withTransaction(async (connection) => {
      const order = await lockOrder(connection, orderId);
      if (order.status !== 'picked_up' || order.rider_id === null) {
        throw invalidTransition(order.status, 'delivered');
      }
      await changeStatus(connection, order, 'delivered', changedByUserId);
      return readUpdatedOrder(connection, orderId);
    });
  }

  return {
    acceptOrder,
    retryAcceptedOrder,
    cancelOrder,
    markPickedUp,
    markDelivered,
  };
}

module.exports = {
  createOrderLifecycleService,
  VALID_TRANSITIONS,
};
