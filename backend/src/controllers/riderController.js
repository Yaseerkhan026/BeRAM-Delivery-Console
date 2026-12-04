const { createRiderRepository } = require('../models/riderRepository');

function createRiderController(riders = createRiderRepository()) {
  return {
    async getAllRiders(req, res, next) {
      try {
        const ridersList = await riders.findAll();
        return res.status(200).json({
          success: true,
          data: ridersList,
        });
      } catch (error) {
        return next(error);
      }
    },
  };
}

module.exports = { createRiderController };
