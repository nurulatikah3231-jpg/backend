const { default: makeWASocket, useMultiFileAuthState, DisconnectReason } = require('@pahinak/bails');
const qrcode = require('qrcode-terminal');
const fs = require('fs');
const path = require('path');
const pino = require('pino');

class WhatsAppService {
  constructor() {
    this.socket = null;
    this.isConnected = false;
    this.qrCode = null;
    this.pairingCode = null;
    this.connectionStatus = 'disconnected';
    this.authDir = path.join(__dirname, '../../whatsapp_auth');
    this.qrFile = path.join(__dirname, '../../whatsapp_auth/qrcode.txt');
    this.messageQueue = [];
    this.isProcessingQueue = false;
    this.reconnectAttempts = 0;
    this.maxReconnectAttempts = 5;
    this.pendingPairingPhone = null;
    
    // Ensure auth directory exists
    if (!fs.existsSync(this.authDir)) {
      fs.mkdirSync(this.authDir, { recursive: true });
    }
  }

  // Initialize WhatsApp connection with pairing code
  async initializeWithPairingCode(phoneNumber) {
    try {
      console.log('[WHATSAPP] Initializing WhatsApp with pairing code for:', phoneNumber);
      
      // Store phone for later use
      this.pendingPairingPhone = phoneNumber;
      
      // Format phone number (62xxx)
      const formattedPhone = phoneNumber.replace(/^0/, '62').replace(/\D/g, '');
      
      const { state, saveCreds } = await useMultiFileAuthState(this.authDir);
      
      const logger = pino({ level: 'silent' });
      
      this.socket = makeWASocket({
        auth: state,
        logger,
        // Browser info for better compatibility
        browser: ['AUTOPAY', 'Chrome', '10.0'],
      });

      // Wait for connection and request pairing code
      return new Promise((resolve) => {
        let pairingCodeRequested = false;
        let resolved = false;
        
        const safeResolve = (result) => {
          if (!resolved) {
            resolved = true;
            resolve(result);
          }
        };
        
        this.socket.ev.on('connection.update', async (update) => {
          const { connection, lastDisconnect, qr } = update;
          
          console.log('[WHATSAPP] Connection update:', { connection, qr: !!qr, lastDisconnect: !!lastDisconnect });
          
          if (qr && !pairingCodeRequested) {
            this.qrCode = qr;
            this.connectionStatus = 'scanning';
            console.log('[WHATSAPP] QR Code generated, scan with WhatsApp');
            qrcode.generate(qr, { small: true });
            
            // Save QR code to file for frontend access
            try {
              fs.writeFileSync(this.qrFile, qr);
            } catch (e) {
              console.error('[WHATSAPP] Failed to save QR to file:', e);
            }
          }
          
          // When connection is open and not authenticated, request pairing code
          // This is the key: we request pairing code when connection is open but not yet connected
          if (connection === 'open' && !this.isConnected && !pairingCodeRequested) {
            pairingCodeRequested = true;
            try {
              // Request pairing code from WhatsApp
              console.log('[WHATSAPP] Requesting pairing code for:', formattedPhone);
              const code = await this.socket.requestPairingCode(formattedPhone);
              console.log('[WHATSAPP] Pairing code received:', code);
              this.pairingCode = code;
              this.connectionStatus = 'pairing';
              // Return the pairing code to the caller
              safeResolve({ success: true, pairingCode: code });
            } catch (err) {
              console.error('[WHATSAPP] Failed to request pairing code:', err);
              // If pairing code fails, return false
              safeResolve({ success: false, error: err.message });
            }
          }
          
          if (connection === 'close') {
            const shouldReconnect = lastDisconnect?.error?.output?.statusCode !== DisconnectReason.loggedOut;
            console.log(`[WHATSAPP] Connection closed, reconnecting: ${shouldReconnect}`);
            this.isConnected = false;
            this.connectionStatus = 'disconnected';
            
            if (shouldReconnect && this.reconnectAttempts < this.maxReconnectAttempts) {
              this.reconnectAttempts++;
              // Reset flags for reconnect
              pairingCodeRequested = false;
              // Add delay before reconnect (5 seconds)
              setTimeout(() => {
                console.log(`[WHATSAPP] Reconnecting attempt ${this.reconnectAttempts}/${this.maxReconnectAttempts}...`);
                this.initializeWithPairingCode(phoneNumber);
              }, 5000);
            } else if (this.reconnectAttempts >= this.maxReconnectAttempts) {
              console.log('[WHATSAPP] Max reconnect attempts reached, stopping');
              this.connectionStatus = 'error';
            }
            
            if (!pairingCodeRequested) {
              safeResolve({ success: false, error: 'Connection closed before pairing code was received' });
            }
          } else if (connection === 'open' && this.isConnected) {
            console.log('[WHATSAPP] Already connected, skipping');
          } else if (connection === 'open' && pairingCodeRequested) {
            // This means pairing was successful and connection is now fully open
            this.isConnected = true;
            this.connectionStatus = 'connected';
            this.qrCode = null;
            this.pairingCode = null;
            console.log('[WHATSAPP] Connected successfully!');
            
            // Process queued messages
            this.processMessageQueue();
          }
        });

        // Listen for credentials update
        this.socket.ev.on('creds.update', saveCreds);

        // Listen for incoming messages (for future use)
        this.socket.ev.on('messages.upsert', (m) => {
          console.log('[WHATSAPP] Received message:', JSON.stringify(m, undefined, 2));
        });
        
        // Timeout after 60 seconds
        setTimeout(() => {
          if (!resolved) {
            console.log('[WHATSAPP] Timeout waiting for connection');
            safeResolve({ success: false, error: 'Timeout waiting for WhatsApp connection' });
          }
        }, 60000);
      });
    } catch (error) {
      console.error('[WHATSAPP] Initialization with pairing code error:', error);
      this.connectionStatus = 'error';
      this.isConnected = false;
      return { success: false, error: error.message };
    }
  }

  // Format phone number to WhatsApp format (62xxx for Indonesia)
  formatPhoneNumber(phone) {
    let formatted = phone.replace(/^0/, '');
    if (!formatted.startsWith('62')) {
      formatted = '62' + formatted;
    }
    // Remove any non-numeric characters
    formatted = formatted.replace(/\D/g, '');
    return formatted;
  }

  // Send message via Baileys
  async sendMessage(to, message) {
    if (!this.socket || !this.isConnected) {
      console.log('[WHATSAPP] Not connected, queuing message');
      this.messageQueue.push({ to, message });
      return { success: false, message: 'Not connected, message queued' };
    }

    try {
      const formattedPhone = this.formatPhoneNumber(to) + '@s.whatsapp.net';
      
      await this.socket.sendMessage(formattedPhone, { text: message });
      
      console.log(`[WHATSAPP] Message sent successfully to ${to}`);
      return { success: true, message: 'Message sent successfully' };
    } catch (error) {
      console.error('[WHATSAPP] Error sending message:', error);
      return { success: false, error: error.message };
    }
  }

  // Process queued messages
  async processMessageQueue() {
    if (this.isProcessingQueue || this.messageQueue.length === 0) {
      return;
    }

    this.isProcessingQueue = true;
    console.log(`[WHATSAPP] Processing ${this.messageQueue.length} queued messages`);

    while (this.messageQueue.length > 0) {
      const { to, message } = this.messageQueue.shift();
      await this.sendMessage(to, message);
      // Small delay between messages
      await new Promise(resolve => setTimeout(resolve, 1000));
    }

    this.isProcessingQueue = false;
  }

  // Send pairing code
  async sendPairingCode(phone, code, role) {
    const message = `🔐 *Kode Pendaftaran AUTOPAY*\n\nKode verifikasi Anda: *${code}*\n\nKode ini berlaku selama 15 menit.\n\nJika Anda tidak meminta kode ini, abaikan pesan ini.`;
    return await this.sendMessage(phone, message);
  }

  // Send password reset code
  async sendPasswordResetCode(phone, code) {
    const message = `🔑 *Reset Password AUTOPAY*\n\nKode reset password Anda: *${code}*\n\nKode ini berlaku selama 1 jam.\n\nJika Anda tidak meminta reset password, abaikan pesan ini.`;
    return await this.sendMessage(phone, message);
  }

  // Send order notification
  async sendOrderNotification(phone, orderNumber, totalAmount) {
    const message = `📦 *Pesanan Baru AUTOPAY*\n\nNomor Pesanan: *${orderNumber}*\nTotal: *Rp ${totalAmount.toLocaleString('id-ID')}*\n\nTerima kasih telah berbelanja di AUTOPAY!`;
    return await this.sendMessage(phone, message);
  }

  // Send payment success notification
  async sendPaymentSuccess(phone, orderNumber) {
    const message = `✅ *Pembayaran Berhasil*\n\nPembayaran untuk pesanan *${orderNumber}* telah dikonfirmasi.\n\nLink download akan dikirim segera.`;
    return await this.sendMessage(phone, message);
  }

  // Get QR code for pairing
  getQRCode() {
    return this.qrCode;
  }

  // Get pairing code
  getPairingCode() {
    return this.pairingCode;
  }

  // Check connection status
  getStatus() {
    return {
      isConnected: this.isConnected,
      connectionStatus: this.connectionStatus,
      qrCode: this.qrCode,
      pairingCode: this.pairingCode,
      queuedMessages: this.messageQueue.length
    };
  }

  // Logout and clear session
  async logout() {
    if (this.socket) {
      await this.socket.logout();
      this.socket = null;
      this.isConnected = false;
      this.connectionStatus = 'disconnected';
      this.qrCode = null;
      this.pairingCode = null;
      
      // Clear auth files
      if (fs.existsSync(this.authDir)) {
        fs.rmSync(this.authDir, { recursive: true, force: true });
        fs.mkdirSync(this.authDir, { recursive: true });
      }
      
      console.log('[WHATSAPP] Logged out successfully');
      return true;
    }
    return false;
  }
}

module.exports = new WhatsAppService();
