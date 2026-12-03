const express = require('express');
const { getDbTest } = require('../controllers/dbController');

const router = express.Router();

router.get('/db-test', getDbTest);

module.exports = router;
