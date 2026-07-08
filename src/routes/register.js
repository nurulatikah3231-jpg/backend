const express = require('express');
const router = express.Router();
const { requestPairingCode, verifyPairingCode, register, requestPairingCodeValidation, verifyPairingCodeValidation, registerValidation } = require('../controllers/registerController');
const { validateRequest, sanitizeInput } = require('../middleware/security');

// Public registration routes
router.post('/request', sanitizeInput, requestPairingCodeValidation, validateRequest(requestPairingCodeValidation), requestPairingCode);
router.post('/verify', sanitizeInput, verifyPairingCodeValidation, validateRequest(verifyPairingCodeValidation), verifyPairingCode);
router.post('/register', sanitizeInput, registerValidation, validateRequest(registerValidation), register);

module.exports = router;
