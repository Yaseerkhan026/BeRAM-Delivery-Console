const { createStoreRepository } = require('../models/storeRepository');

function createStoreController(stores = createStoreRepository()) {
  return {
    async getAllStores(req, res, next) {
      try {
        const storesList = await stores.findAll();
        return res.status(200).json({
          success: true,
          data: storesList,
        });
      } catch (error) {
        return next(error);
      }
    },
  };
}

module.exports = { createStoreController };
