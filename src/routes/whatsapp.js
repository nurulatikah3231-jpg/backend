const express = require('express');
const router = express.Router();
const whatsappService = require('../services/whatsappService');
const { authenticate, adminOnly } = require('../middleware/auth');
const crypto = require('crypto');

// Store pairing code for WhatsApp connection
let storedPairingCode = null;

// Generate 8-digit pairing code
const generatePairingCode = () => {
  return crypto.randomInt(10000000, 99999999).toString();
};

// Request pairing code for WhatsApp connection
router.post('/request-pairing', authenticate, adminOnly, async (req, res) => {
  try {
    const { phone } = req.body;
    
    if (!phone) {
      return res.status(400).json({
        success: false,
        message: 'Nomor telepon harus diisi'
      });
    }
    
    // Initialize WhatsApp with pairing code
    const result = await whatsappService.initializeWithPairingCode(phone);
    
    if (result.success) {
      res.json({
        success: true,
        message: 'Koneksi WhatsApp dimulai. Masukkan kode pairing di WhatsApp Anda.',
        data: {
          pairingCode: result.pairingCode,
          phone,
          usePairingCode: true
        }
      });
    } else {
      res.status(500).json({
        success: false,
        message: result.error || 'Gagal menginisialisasi WhatsApp'
      });
    }
  } catch (error) {
    console.error('Request pairing code error:', error);
    res.status(500).json({
      success: false,
      message: 'Gagal menginisialisasi WhatsApp'
    });
  }
});

// Connect with pairing code (this is now handled in request-pairing, this is just for status check)
router.post('/connect-pairing', authenticate, adminOnly, async (req, res) => {
  try {
    // The connection is already in progress from request-pairing
    // This endpoint is just to check if the connection is successful
    const status = whatsappService.getStatus();
    
    if (status.isConnected) {
      res.json({
        success: true,
        message: 'WhatsApp sudah terhubung'
      });
    } else if (status.connectionStatus === 'pairing') {
      res.json({
        success: true,
        message: 'Menunggu pairing... Masukkan kode di WhatsApp Anda'
      });
    } else {
      res.json({
        success: false,
        message: 'WhatsApp belum terhubung. Silakan request kode pairing dulu.'
      });
    }
  } catch (error) {
    console.error('Connect pairing error:', error);
    res.status(500).json({
      success: false,
      message: 'Gagal menghubungkan WhatsApp'
    });
  }
});

// Initialize WhatsApp connection (admin only)
// NOTE: The supported connection method is the pairing code flow via POST /request-pairing.
// This endpoint is kept for backwards compatibility and guides clients to the correct flow.
router.post('/connect', authenticate, adminOnly, (req, res) => {
  res.status(400).json({
    success: false,
    message: 'Gunakan endpoint /request-pairing untuk menghubungkan WhatsApp dengan kode pairing.'
  });
});

// Get QR code for pairing (admin only)
router.get('/qr', authenticate, adminOnly, (req, res) => {
  try {
    const qrCode = whatsappService.getQRCode();
    const status = whatsappService.getStatus();
    
    res.json({
      success: true,
      data: {
        qrCode: qrCode,
        status: status.connectionStatus,
        isConnected: status.isConnected
      }
    });
  } catch (error) {
    console.error('Get QR code error:', error);
    res.status(500).json({
      success: false,
      message: 'Gagal memuat QR code'
    });
  }
});

// Get WhatsApp connection status (admin only)
router.get('/status', authenticate, adminOnly, (req, res) => {
  try {
    const status = whatsappService.getStatus();
    res.json({
      success: true,
      data: status
    });
  } catch (error) {
    console.error('Get WhatsApp status error:', error);
    res.status(500).json({
      success: false,
      message: 'Gagal memuat status WhatsApp'
    });
  }
});

// Test WhatsApp connection (admin only)
router.post('/test', authenticate, adminOnly, async (req, res) => {
  try {
    const { phone } = req.body;
    if (!phone) {
      return res.status(400).json({
        success: false,
        message: 'Nomor telepon harus diisi'
      });
    }

    const result = await whatsappService.sendMessage(
      phone,
      '✅ Test koneksi WhatsApp berhasil!\n\nIni adalah pesan test dari AUTOPAY.'
    );

    res.json({
      success: result.success,
      message: result.success ? 'Pesan test berhasil dikirim' : 'Gagal mengirim pesan test',
      data: result
    });
  } catch (error) {
    console.error('Test WhatsApp error:', error);
    res.status(500).json({
      success: false,
      message: 'Gagal mengirim pesan test'
    });
  }
});

// Logout from WhatsApp (admin only)
router.post('/logout', authenticate, adminOnly, async (req, res) => {
  try {
    const result = await whatsappService.logout();
    
    res.json({
      success: result,
      message: result ? 'Berhasil logout dari WhatsApp' : 'Gagal logout dari WhatsApp'
    });
  } catch (error) {
    console.error('Logout WhatsApp error:', error);
    res.status(500).json({
      success: false,
      message: 'Gagal logout dari WhatsApp'
    });
  }
});

module.exports = router;
