const bcrypt = require('bcryptjs');
const db = require('../config/database');
const { logAudit } = require('../utils/audit');
const { body, validationResult } = require('express-validator');
const crypto = require('crypto');
const whatsappService = require('../services/whatsappService');

// Generate 6-digit pairing code
const generatePairingCode = () => {
  return crypto.randomInt(100000, 999999).toString();
};

// Request pairing code
const requestPairingCode = async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        message: 'Validasi gagal',
        errors: errors.array().map(e => e.msg)
      });
    }

    const { phone, role } = req.body;
    const dbInstance = db.getDb();

    // Check if user already exists
    const existingUser = dbInstance.prepare('SELECT id FROM users WHERE phone = ?').get(phone);
    if (existingUser) {
      return res.status(400).json({
        success: false,
        message: 'Nomor telepon sudah terdaftar'
      });
    }

    // Generate pairing code
    const code = generatePairingCode();
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString(); // 15 minutes

    // Delete any existing unused codes for this phone
    dbInstance.prepare('DELETE FROM pairing_codes WHERE phone = ? AND is_used = 0').run(phone);

    // Insert new pairing code
    dbInstance.prepare(`
      INSERT INTO pairing_codes (phone, code, role, expires_at)
      VALUES (?, ?, ?, ?)
    `).run(phone, code, role || 'customer', expiresAt);

    // Send WhatsApp message with verification code
    let whatsappSent = false;
    try {
      const result = await whatsappService.sendPairingCode(phone, code, role || 'customer');
      whatsappSent = result?.success === true;
    } catch (error) {
      console.error('Failed to send WhatsApp message:', error);
    }

    logAudit(null, 'pairing_code_requested', 'PairingCode', 0, null, { phone, role, whatsappSent }, req.ip, req.get('User-Agent'));

    res.json({
      success: true,
      message: whatsappSent
        ? 'Kode verifikasi telah dikirim ke WhatsApp Anda'
        : 'Kode verifikasi berhasil dibuat. Silakan hubungi admin.',
      data: {
        code,
        whatsappSent,
      }
    });
  } catch (error) {
    console.error('Request pairing code error:', error);
    res.status(500).json({
      success: false,
      message: process.env.NODE_ENV === 'development' ? error.message : 'Terjadi kesalahan server'
    });
  }
};

// Verify pairing code
const verifyPairingCode = async (req, res) => {
  try {
    const { phone, code } = req.body;
    const dbInstance = db.getDb();

    const pairingCode = dbInstance.prepare(`
      SELECT * FROM pairing_codes 
      WHERE phone = ? AND code = ? AND is_used = 0 AND expires_at > ?
    `).get(phone, code, new Date().toISOString());

    if (!pairingCode) {
      return res.status(400).json({
        success: false,
        message: 'Kode tidak valid atau sudah kadaluarsa'
      });
    }

    res.json({
      success: true,
      message: 'Kode valid',
      data: {
        phone: pairingCode.phone,
        role: pairingCode.role
      }
    });
  } catch (error) {
    console.error('Verify pairing code error:', error);
    res.status(500).json({
      success: false,
      message: 'Terjadi kesalahan server'
    });
  }
};

// Register with pairing code
const register = async (req, res) => {
  try {
    const { phone, code, password, name, username, role } = req.body;
    const dbInstance = db.getDb();

    // Verify pairing code
    const pairingCode = dbInstance.prepare(`
      SELECT * FROM pairing_codes 
      WHERE phone = ? AND code = ? AND is_used = 0 AND expires_at > ?
    `).get(phone, code, new Date().toISOString());

    if (!pairingCode) {
      return res.status(400).json({
        success: false,
        message: 'Kode tidak valid atau sudah kadaluarsa'
      });
    }

    // Check if user already exists
    const existingUser = dbInstance.prepare('SELECT id FROM users WHERE phone = ?').get(phone);
    if (existingUser) {
      return res.status(400).json({
        success: false,
        message: 'Nomor telepon sudah terdaftar'
      });
    }

    // Check if username already exists
    const existingUsername = dbInstance.prepare('SELECT id FROM users WHERE username = ?').get(username);
    if (existingUsername) {
      return res.status(400).json({
        success: false,
        message: 'Username sudah digunakan'
      });
    }

    // Hash password
    const hashedPassword = await bcrypt.hash(password, 12);

    // Create user with phone-based email fallback
    const email = `${phone}@whatsapp.local`;
    const result = dbInstance.prepare(`
      INSERT INTO users (name, username, phone, email, password, role)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(name, username, phone, email, hashedPassword, role || 'customer');

    // Mark pairing code as used
    dbInstance.prepare('UPDATE pairing_codes SET is_used = 1 WHERE id = ?').run(pairingCode.id);

    const user = dbInstance.prepare('SELECT id, name, username, phone, role FROM users WHERE id = ?').get(result.lastInsertRowid);

    logAudit(user.id, 'registered', 'User', user.id, null, { phone, role }, req.ip, req.get('User-Agent'));

    res.status(201).json({
      success: true,
      message: 'Pendaftaran berhasil',
      data: {
        user
      }
    });
  } catch (error) {
    console.error('Register error:', error);
    res.status(500).json({
      success: false,
      message: process.env.NODE_ENV === 'development' ? error.message : 'Terjadi kesalahan server'
    });
  }
};

// Validation rules
const requestPairingCodeValidation = [
  body('phone').isMobilePhone('id-ID').withMessage('Format nomor telepon tidak valid'),
  body('role').optional().isIn(['admin', 'customer']).withMessage('Role tidak valid'),
];

const verifyPairingCodeValidation = [
  body('phone').isMobilePhone('id-ID').withMessage('Format nomor telepon tidak valid'),
  body('code').isLength({ min: 6, max: 6 }).withMessage('Kode harus 6 digit'),
];

const registerValidation = [
  body('phone').isMobilePhone('id-ID').withMessage('Format nomor telepon tidak valid'),
  body('code').isLength({ min: 6, max: 6 }).withMessage('Kode harus 6 digit'),
  body('password').isLength({ min: 6 }).withMessage('Password minimal 6 karakter'),
  body('name').isLength({ min: 1 }).withMessage('Nama harus diisi'),
  body('username').isLength({ min: 3 }).withMessage('Username minimal 3 karakter'),
  body('role').optional().isIn(['admin', 'customer']).withMessage('Role tidak valid'),
];

module.exports = {
  requestPairingCode,
  verifyPairingCode,
  register,
  requestPairingCodeValidation,
  verifyPairingCodeValidation,
  registerValidation,
};
