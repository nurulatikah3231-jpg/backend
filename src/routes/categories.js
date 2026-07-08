const express = require('express');
const router = express.Router();
const { getCategories } = require('../controllers/productController');
const { sanitizeInput } = require('../middleware/security');

// Public routes
router.get('/', sanitizeInput, getCategories);

module.exports = router;
