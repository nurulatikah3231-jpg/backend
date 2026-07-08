const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const db = require('../config/database');
const { logAudit } = require('../utils/audit');
const { body, validationResult } = require('express-validator');
const whatsappService = require('../services/whatsappService');

// Generate reset token
const generateResetToken = () => {
  return crypto.randomBytes(32).toString('hex');
};

// Request password reset
const requestPasswordReset = async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        message: 'Validasi gagal',
        errors: errors.array().map(e => e.msg)
      });
    }

    const { phone } = req.body;
    const dbInstance = db.getDb();

    // Check if user exists
    const user = dbInstance.prepare('SELECT id, phone FROM users WHERE phone = ?').get(phone);
    if (!user) {
      // Don't reveal whether phone exists or not (security best practice)
      return res.json({
        success: true,
        message: 'Jika nomor telepon terdaftar, kode reset password akan dikirim ke WhatsApp'
      });
    }

    // Generate reset token
    const token = generateResetToken();
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString(); // 1 hour

    // Delete any existing unused tokens for this phone
    dbInstance.prepare('DELETE FROM password_resets WHERE phone = ? AND is_used = 0').run(phone);

    // Insert new reset token
    dbInstance.prepare(`
      INSERT INTO password_resets (phone, token, expires_at)
      VALUES (?, ?, ?)
    `).run(phone, token, expiresAt);

    logAudit(user.id, 'password_reset_requested', 'User', user.id, null, { phone }, req.ip, req.get('User-Agent'));

    // Send WhatsApp message with reset code
    await whatsappService.sendPasswordResetCode(phone, token);

    res.json({
      success: true,
      message: 'Jika nomor telepon terdaftar, kode reset password akan dikirim ke WhatsApp'
    });
  } catch (error) {
    console.error('Request password reset error:', error);
    res.status(500).json({
      success: false,
      message: 'Terjadi kesalahan server'
    });
  }
};

// Reset password
const resetPassword = async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        message: 'Validasi gagal',
        errors: errors.array().map(e => e.msg)
      });
    }

    const { token, password } = req.body;
    const dbInstance = db.getDb();

    // Find valid reset token
    const resetToken = dbInstance.prepare(`
      SELECT * FROM password_resets 
      WHERE token = ? AND is_used = 0 AND expires_at > ?
    `).get(token, new Date().toISOString());

    if (!resetToken) {
      return res.status(400).json({
        success: false,
        message: 'Token reset password tidak valid atau sudah kadaluarsa'
      });
    }

    // Find user
    const user = dbInstance.prepare('SELECT id FROM users WHERE phone = ?').get(resetToken.phone);
    if (!user) {
      return res.status(400).json({
        success: false,
        message: 'User tidak ditemukan'
      });
    }

    // Hash new password
    const hashedPassword = await bcrypt.hash(password, 12);

    // Update password
    dbInstance.prepare('UPDATE users SET password = ?, updated_at = ? WHERE id = ?').run(hashedPassword, new Date().toISOString(), user.id);

    // Mark token as used
    dbInstance.prepare('UPDATE password_resets SET is_used = 1 WHERE id = ?').run(resetToken.id);

    logAudit(user.id, 'password_reset', 'User', user.id, null, { phone: resetToken.phone }, req.ip, req.get('User-Agent'));

    res.json({
      success: true,
      message: 'Password berhasil direset. Silakan login dengan password baru.'
    });
  } catch (error) {
    console.error('Reset password error:', error);
    res.status(500).json({
      success: false,
      message: 'Terjadi kesalahan server'
    });
  }
};

// Validation rules
const requestPasswordResetValidation = [
  body('phone').isMobilePhone('id-ID').withMessage('Format nomor telepon tidak valid'),
];

const resetPasswordValidation = [
  body('token').notEmpty().withMessage('Token harus diisi'),
  body('password').isLength({ min: 6 }).withMessage('Password minimal 6 karakter'),
];

module.exports = {
  requestPasswordReset,
  resetPassword,
  requestPasswordResetValidation,
  resetPasswordValidation,
};
