const { body, query, validationResult } = require('express-validator');
const { logAudit } = require('../utils/audit');

// In-memory IP blocking store (use Redis in production)
const blockedIPs = new Map();
const failedAttempts = new Map();

const BLOCK_DURATION = 30 * 60 * 1000; // 30 minutes
const MAX_FAILED_ATTEMPTS = 5;

// Clean up expired blocks periodically
setInterval(() => {
  const now = Date.now();
  for (const [ip, blockTime] of blockedIPs.entries()) {
    if (now - blockTime > BLOCK_DURATION) {
      blockedIPs.delete(ip);
      failedAttempts.delete(ip);
    }
  }
}, 60 * 1000);

// WAF - Block suspicious requests
const blockSuspiciousRequests = (req, res, next) => {
  const ip = req.ip || req.connection.remoteAddress;

  // Skip IP blocking for localhost in development
  const isLocalhost = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
  if (process.env.NODE_ENV !== 'production' && isLocalhost) {
    return next();
  }

  // Check if IP is blocked
  if (blockedIPs.has(ip)) {
    logAudit(null, 'blocked_ip_access', 'WAF', 0, null, { url: req.url, ip }, req.ip, req.get('User-Agent'));
    return res.status(403).json({ success: false, message: 'Akses ditolak' });
  }

  const suspiciousPatterns = [
    /(\b(union|select|insert|update|delete|drop|create|alter|exec|script)\b)/i,
    /(<script|javascript:|onload=|onerror=|onclick=)/i,
    /(\.\.(\/|\\))/g,
    /(eval|function\s*\()/i,
    /(base64_decode|base64_encode|phpinfo|shell_exec)/i,
    // Admin path probing (only block direct access, not legitimate API routes)
    /(\/administrator|\/wp-admin|\/admin\/index|\/admin\/panel|\/admin\/dashboard|\/admin\/control)/i,
    // Block /admin/login only when it's a direct path (not /api/v1/login/admin/login)
    /^(?!\/api\/v1\/login\/admin\/login$)(\/admin\/login)/i,
    // Common scanner patterns
    /(\.git|\/env|\/\.env|\/config\.php|\/web\.config|\/backup|\/dump|\/sql)/i,
    // SQL injection via parameters
    /(sleep|benchmark|waitfor|delay)\s*\(/i,
    // NoSQL injection
    /\$where|\$ne|\$gt|\$lt|\$regex/i,
    // Path traversal variants
    /(\/\.\.\/|\.\.\\|%2e%2e%2f|%2e%2e\/)/i,
  ];

  // Block common scanner user agents
  const scannerUserAgents = [
    /sqlmap/i,
    /nmap/i,
    /nikto/i,
    /dirbuster/i,
    /gobuster/i,
    /wfuzz/i,
    /burp/i,
    /owasp/i,
    /acunetix/i,
    /nessus/i,
    /openvas/i,
    /wpscan/i,
    /joomscan/i,
    /droopescan/i,
    /masscan/i,
    /zap/i,
    /netsparker/i,
    /appscan/i,
    /webinspect/i,
    /qualys/i,
    /rapid7/i,
    /tenable/i,
    /detectify/i,
    /sucuri/i,
    /wordfence/i,
  ];

  const userAgent = req.get('User-Agent') || '';
  if (scannerUserAgents.some(pattern => pattern.test(userAgent))) {
    logAudit(null, 'scanner_blocked', 'WAF', 0, null, { url: req.url, userAgent }, req.ip, userAgent);
    blockIP(ip);
    return res.status(403).json({ success: false, message: 'Akses ditolak' });
  }

  const checkValue = (value) => {
    if (typeof value !== 'string') return false;
    return suspiciousPatterns.some(pattern => pattern.test(value));
  };

  // Check URL path for admin probing
  if (checkValue(req.url)) {
    logAudit(null, 'suspicious_request_blocked', 'WAF', 0, null, { url: req.url, ip }, req.ip, req.get('User-Agent'));
    blockIP(ip);
    return res.status(403).json({ success: false, message: 'Akses ditolak' });
  }

  // Check query params
  const queryParams = Object.values(req.query).flat();
  if (queryParams.some(checkValue)) {
    logAudit(null, 'suspicious_request_blocked', 'WAF', 0, null, { url: req.url, query: req.query }, req.ip, req.get('User-Agent'));
    blockIP(ip);
    return res.status(403).json({ success: false, message: 'Akses ditolak' });
  }

  // Check body
  if (req.body && typeof req.body === 'object') {
    const bodyValues = Object.values(req.body).flat();
    if (bodyValues.some(checkValue)) {
      logAudit(null, 'suspicious_request_blocked', 'WAF', 0, null, { url: req.url }, req.ip, req.get('User-Agent'));
      blockIP(ip);
      return res.status(403).json({ success: false, message: 'Akses ditolak' });
    }
  }

  next();
};

// Block IP function
const blockIP = (ip) => {
  if (!ip) return;
  // Skip blocking localhost in development
  const isLocalhost = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
  if (process.env.NODE_ENV !== 'production' && isLocalhost) {
    return;
  }
  blockedIPs.set(ip, Date.now());
  console.log(`[WAF] IP ${ip} has been blocked for ${BLOCK_DURATION / 1000 / 60} minutes`);
};

// Record failed login attempt
const recordFailedAttempt = (ip) => {
  if (!ip) return;
  // Skip tracking localhost in development
  const isLocalhost = ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
  if (process.env.NODE_ENV !== 'production' && isLocalhost) {
    return;
  }
  const attempts = (failedAttempts.get(ip) || 0) + 1;
  failedAttempts.set(ip, attempts);

  if (attempts >= MAX_FAILED_ATTEMPTS) {
    blockIP(ip);
    logAudit(null, 'ip_blocked', 'WAF', 0, null, { ip, attempts }, ip, null);
  }
};

// Reset failed attempts on successful auth
const resetFailedAttempts = (ip) => {
  if (!ip) return;
  failedAttempts.set(ip, 0);
};

// Request Logger with security info
const requestLogger = (req, res, next) => {
  const start = Date.now();

  res.on('finish', () => {
    const duration = Date.now() - start;
    const logData = {
      method: req.method,
      url: req.url,
      status: res.statusCode,
      duration: `${duration}ms`,
      ip: req.ip,
      userAgent: req.get('User-Agent'),
      userId: req.user?.id || null,
    };

    if (res.statusCode >= 400) {
      console.log(`[SECURITY] ${req.method} ${req.url} - ${res.statusCode} - ${duration}ms - IP: ${req.ip}`);
    } else {
      console.log(`[${req.method}] ${req.url} - ${res.statusCode} - ${duration}ms`);
    }
  });

  next();
};

// Input Sanitization
const sanitizeInput = (req, res, next) => {
  const sanitize = (obj) => {
    if (typeof obj === 'string') {
      return obj.trim().replace(/[<>]/g, '');
    }
    if (Array.isArray(obj)) {
      return obj.map(sanitize);
    }
    if (obj && typeof obj === 'object') {
      const sanitized = {};
      for (const key in obj) {
        if (obj.hasOwnProperty(key)) {
          sanitized[key] = sanitize(obj[key]);
        }
      }
      return sanitized;
    }
    return obj;
  };

  if (req.body) req.body = sanitize(req.body);
  if (req.query) req.query = sanitize(req.query);
  if (req.params) req.params = sanitize(req.params);

  next();
};

// Validate request
const validateRequest = (validations) => {
  return async (req, res, next) => {
    await Promise.all(validations.map(validation => validation.run(req)));

    const errors = validationResult(req);
    if (errors.isEmpty()) {
      return next();
    }

    const errorMessages = errors.array().map(err => err.msg);
    res.status(400).json({
      success: false,
      message: 'Validasi gagal',
      errors: errorMessages
    });
  };
};

// Common validation rules
const validatePagination = [
  query('page').optional().isInt({ min: 1 }).withMessage('Halaman harus berupa angka positif'),
  query('per_page').optional().isInt({ min: 1, max: 100 }).withMessage('Per halaman harus antara 1-100'),
];

const validateSearch = [
  query('search').optional().isLength({ max: 100 }).withMessage('Pencarian terlalu panjang'),
];

module.exports = {
  blockSuspiciousRequests,
  requestLogger,
  sanitizeInput,
  validateRequest,
  validatePagination,
  validateSearch,
  blockIP,
  recordFailedAttempt,
  resetFailedAttempts,
  blockedIPs,
  failedAttempts,
};
