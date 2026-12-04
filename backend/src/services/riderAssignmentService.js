const { createOrderRepository } = require('../models/orderRepository');
const { createRiderRepository } = require('../models/riderRepository');
const { OrderLifecycleError } = require('./orderLifecycleError');

const MAX_ACTIVE_ORDERS = 2;
const EARTH_RADIUS_KM = 6371;

function isValidCoordinatePair(latitude, longitude) {
  const lat = Number(latitude);
  const lon = Number(longitude);
  return Number.isFinite(lat) && Number.isFinite(lon)
    && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180;
}

function haversineDistanceKm(latitude1, longitude1, latitude2, longitude2) {
  const toRadians = (degrees) => (degrees * Math.PI) / 180;
  const lat1 = toRadians(Number(latitude1));
  const lat2 = toRadians(Number(latitude2));
  const deltaLat = toRadians(Number(latitude2) - Number(latitude1));
  const deltaLon = toRadians(Number(longitude2) - Number(longitude1));
  const haversine = Math.sin(deltaLat / 2) ** 2
    + Math.cos(lat1) * Math.cos(lat2) * Math.sin(deltaLon / 2) ** 2;
  const boundedHaversine = Math.min(1, Math.max(0, haversine));
  return 2 * EARTH_RADIUS_KM
    * Math.atan2(Math.sqrt(boundedHaversine), Math.sqrt(1 - boundedHaversine));
}

function compareUserIds(left, right) {
  const leftId = BigInt(left);
  const rightId = BigInt(right);
  return leftId < rightId ? -1 : leftId > rightId ? 1 : 0;
}

function createRiderAssignmentService({
  riders = createRiderRepository(),
  orders = createOrderRepository(),
} = {}) {
  async function assignAcceptedOrder(connection, order, changedByUserId = null) {
    if (order.status !== 'accepted' || order.rider_id !== null) {
      throw new OrderLifecycleError(
        'Only an unassigned accepted order can be assigned.',
        409,
        'INVALID_ORDER_TRANSITION'
      );
    }

    if (!isValidCoordinatePair(order.store_latitude, order.store_longitude)) {
      throw new Error('The order store has invalid coordinates.');
    }

    const candidates = await riders.findAssignmentCandidates(connection);
    candidates.sort((left, right) => compareUserIds(left.rider_user_id, right.rider_user_id));
    let nearest = null;

    for (const candidate of candidates) {
      const rider = await riders.lockAssignmentCandidate(connection, candidate);
      if (!rider
        || rider.role !== 'rider'
        || Number(rider.is_active) !== 1
        || Number(rider.is_available) !== 1
        || !isValidCoordinatePair(rider.current_latitude, rider.current_longitude)) {
        continue;
      }

      const activeOrderCount = await riders.countActiveOrders(connection, rider.rider_user_id);
      if (activeOrderCount >= MAX_ACTIVE_ORDERS) continue;

      const distanceKm = haversineDistanceKm(
        order.store_latitude,
        order.store_longitude,
        rider.current_latitude,
        rider.current_longitude
      );
      if (!nearest
        || distanceKm < nearest.distanceKm
        || (distanceKm === nearest.distanceKm
          && compareUserIds(rider.rider_user_id, nearest.rider.rider_user_id) < 0)) {
        nearest = { rider, distanceKm };
      }
    }

    if (!nearest) {
      return {
        assigned: false,
        rider_user_id: null,
        reason: 'no_eligible_rider',
      };
    }

    const transitioned = await orders.transitionStatus(connection, {
      orderId: order.id,
      fromStatus: 'accepted',
      toStatus: 'rider_assigned',
      changedByUserId,
      riderUserId: nearest.rider.rider_user_id,
    });
    if (!transitioned) {
      throw new OrderLifecycleError(
        'Order is no longer available for assignment.',
        409,
        'INVALID_ORDER_TRANSITION'
      );
    }

    return {
      assigned: true,
      rider_user_id: nearest.rider.rider_user_id,
      rider_profile_id: nearest.rider.rider_profile_id,
      rider_name: nearest.rider.name,
      distance_km: Number(nearest.distanceKm.toFixed(3)),
    };
  }

  return { assignAcceptedOrder };
}

module.exports = {
  createRiderAssignmentService,
  haversineDistanceKm,
  isValidCoordinatePair,
  MAX_ACTIVE_ORDERS,
};
