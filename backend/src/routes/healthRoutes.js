const express = require('express');
const { getTest, getHealth } = require('../controllers/healthController');

const router = express.Router();

router.get('/test', getTest);
router.get('/health', getHealth);

module.exports = router;
