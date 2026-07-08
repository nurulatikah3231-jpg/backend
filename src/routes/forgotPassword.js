const express = require('express');
const router = express.Router();
const { requestPasswordReset, resetPassword, requestPasswordResetValidation, resetPasswordValidation } = require('../controllers/forgotPasswordController');
const { validateRequest, sanitizeInput } = require('../middleware/security');

// Public password reset routes
router.post('/request', sanitizeInput, requestPasswordResetValidation, validateRequest(requestPasswordResetValidation), requestPasswordReset);
router.post('/reset', sanitizeInput, resetPasswordValidation, validateRequest(resetPasswordValidation), resetPassword);

module.exports = router;
