const express = require('express');
const cors = require('cors');
const env = require('./config/env');
const healthRoutes = require('./routes/healthRoutes');
const dbRoutes = require('./routes/dbRoutes');
const { validateAuthConfig, allowedOrigins } = require('./config/auth');
const { createUserRepository } = require('./models/userRepository');
const { createOrderRepository } = require('./models/orderRepository');
const { createStoreRepository } = require('./models/storeRepository');
const { createRiderRepository } = require('./models/riderRepository');
const { pool } = require('./config/database');
const { createAuthenticate } = require('./middleware/auth');
const { createOrderLifecycleService } = require('./services/orderLifecycleService');
const { createAuthRoutes } = require('./routes/authRoutes');
const { createOrderRoutes } = require('./routes/orderRoutes');
const { createStoreRoutes } = require('./routes/storeRoutes');
const { createRiderRoutes } = require('./routes/riderRoutes');

function createApp({
  databasePool = pool,
  users = createUserRepository(databasePool),
  orders = createOrderRepository(databasePool),
  stores = createStoreRepository(databasePool),
  riders = createRiderRepository(databasePool),
  lifecycleService = createOrderLifecycleService({ databasePool, orders, riders }),
  jwtConfig = validateAuthConfig(),
  loginLimit = 10,
  configureRoutes,
} = {}) {
  const app = express();
  app.disable('x-powered-by');

  const origins = allowedOrigins();
  const authenticate = createAuthenticate({ users, jwtConfig });
  app.use(cors({ origin: origins, methods: ['GET', 'POST', 'OPTIONS'], allowedHeaders: ['Content-Type', 'Authorization'] }));
  app.use(express.json({ limit: '16kb' }));

  app.use('/api/auth', createAuthRoutes({ users, jwtConfig, loginLimit }));
  app.use('/api', healthRoutes);
  app.use('/api', dbRoutes);
  app.use('/api', createOrderRoutes({ authenticate, orders, lifecycleService }));
  app.use('/api', createStoreRoutes({ authenticate, stores }));
  app.use('/api', createRiderRoutes({ authenticate, riders }));
  if (configureRoutes) configureRoutes(app);

  app.use((req, res) => {
    res.status(404).json({ success: false, message: 'Route not found.' });
  });

  app.use((err, req, res, next) => {
    const statusCode = err.type === 'entity.parse.failed' ? 400 : err.type === 'entity.too.large' ? 413 : 500;
    res.status(statusCode).json({
      success: false,
      message: statusCode === 400 ? 'Invalid JSON request body.' : statusCode === 413 ? 'Request body too large.' : 'Internal server error.',
    });
  });
  return app;
}

const app = createApp();

if (require.main === module) {
  app.listen(env.port, () => {
    console.log(`Server listening on port ${env.port} (${env.nodeEnv})`);
  });
}

module.exports = { app, createApp };
