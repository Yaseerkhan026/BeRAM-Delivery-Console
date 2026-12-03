const env = require('../config/env');

/**
 * Confirm the Express backend is reachable and responding with JSON.
 */
function getTest(req, res) {
  res.status(200).json({
    success: true,
    message: 'BeRAM Delivery Console backend is working.',
    timestamp: new Date().toISOString(),
  });
}

/**
 * Report current Express server health and runtime metadata.
 */
function getHealth(req, res) {
  res.status(200).json({
    status: 'ok',
    service: 'beram-delivery-backend',
    environment: env.nodeEnv,
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
  });
}

module.exports = {
  getTest,
  getHealth,
};
