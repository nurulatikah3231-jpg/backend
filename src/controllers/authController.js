const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const db = require('../config/database');
const { logAudit } = require('../utils/audit');
const { body, validationResult } = require('express-validator');
const { recordFailedAttempt, resetFailedAttempts, blockedIPs, failedAttempts } = require('../middleware/security');

const generateToken = (userId) => {
  return jwt.sign({ id: userId }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRES_IN || '7d',
  });
};

const login = async (req, res) => {
  try {
    const ip = req.ip || req.connection.remoteAddress;

    // Check if IP is blocked
    if (blockedIPs.has(ip)) {
      logAudit(null, 'blocked_ip_login_attempt', 'User', 0, null, { username: req.body.username, ip }, ip, req.get('User-Agent'));
      return res.status(403).json({
        success: false,
        message: 'Terlalu banyak percobaan login. Silakan coba lagi nanti.'
      });
    }

    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      recordFailedAttempt(ip);
      return res.status(400).json({
        success: false,
        message: 'Validasi gagal',
        errors: errors.array().map(e => e.msg)
      });
    }

    const { username, password } = req.body;
    const dbInstance = db.getDb();

    // Find user by username (any role)
    const user = dbInstance.prepare('SELECT * FROM users WHERE username = ?').get(username);

    if (!user) {
      logAudit(null, 'login_failed', 'User', 0, null, { username, reason: 'User not found' }, req.ip, req.get('User-Agent'));
      recordFailedAttempt(ip);
      const attempts = failedAttempts.get(ip) || 0;
      if (attempts > 0) {
        await new Promise(resolve => setTimeout(resolve, Math.min(attempts * 1000, 10000)));
      }
      return res.status(401).json({
        success: false,
        message: 'Username atau password salah'
      });
    }

    const isPasswordValid = await bcrypt.compare(password, user.password);
    if (!isPasswordValid) {
      logAudit(user.id, 'login_failed', 'User', user.id, null, { username, reason: 'Invalid password' }, req.ip, req.get('User-Agent'));
      recordFailedAttempt(ip);
      const attempts = failedAttempts.get(ip) || 0;
      if (attempts > 0) {
        await new Promise(resolve => setTimeout(resolve, Math.min(attempts * 1000, 10000)));
      }
      return res.status(401).json({
        success: false,
        message: 'Username atau password salah'
      });
    }

    if (user.is_blocked) {
      logAudit(user.id, 'login_blocked', 'User', user.id, null, { username, reason: 'Account blocked' }, req.ip, req.get('User-Agent'));
      return res.status(403).json({
        success: false,
        message: 'Akun Anda diblokir'
      });
    }

    const token = generateToken(user.id);

    // Update last login
    dbInstance.prepare('UPDATE users SET updated_at = ? WHERE id = ?').run(new Date().toISOString(), user.id);

    // Reset failed attempts on successful login
    resetFailedAttempts(ip);

    logAudit(user.id, 'logged_in', 'User', user.id, null, { username: user.username, role: user.role }, req.ip, req.get('User-Agent'));

    // Set HTTP-only cookie for security
    res.cookie('token', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: process.env.NODE_ENV === 'production' ? 'strict' : 'lax',
      maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
    });

    res.json({
      success: true,
      message: 'Login berhasil',
      data: {
        user: {
          id: user.id,
          name: user.name,
          username: user.username,
          phone: user.phone,
          role: user.role,
        },
        token,
      }
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({
      success: false,
      message: 'Terjadi kesalahan server'
    });
  }
};

const logout = (req, res) => {
  try {
    if (req.user) {
      logAudit(req.user.id, 'logged_out', 'User', req.user.id, null, { username: req.user.username }, req.ip, req.get('User-Agent'));
    }
    
    // Clear the HTTP-only cookie
    res.clearCookie('token');
    
    res.json({
      success: true,
      message: 'Logout berhasil'
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Terjadi kesalahan server'
    });
  }
};

const me = (req, res) => {
  res.json({
    success: true,
    data: {
      user: req.user
    }
  });
};

const loginValidation = [
  body('username').isLength({ min: 3 }).withMessage('Username minimal 3 karakter'),
  body('password').notEmpty().withMessage('Password harus diisi'),
];

module.exports = {
  login,
  logout,
  me,
  loginValidation,
};
