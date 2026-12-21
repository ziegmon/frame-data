/* ==========================================================================
   SF6 FRAME DUEL — Online P2P Room-Code Multiplayer (PeerJS / WebRTC)
   ========================================================================== */

class DuelNetwork {
  constructor(handlers) {
    this.handlers = handlers || {};
    this.peer = null;
    this.conn = null;
    this.isHost = false;
    this.roomCode = null;
    this.connected = false;
    this.prefix = 'sf6fd-v1-';
  }

  generateCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    for (let i = 0; i < 4; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
    return code;
  }

  checkPeerAvailable() {
    if (typeof Peer === 'undefined') {
      throw new Error('PeerJS failed to load. Check your internet connection.');
    }
  }

  createRoom(onReady, onError) {
    this.disconnect();
    try {
      this.checkPeerAvailable();
    } catch (e) {
      if (onError) onError(e.message);
      return;
    }

    this.isHost = true;
    this.roomCode = this.generateCode();
    const peerId = this.prefix + this.roomCode;

    this.peer = new Peer(peerId, {
      debug: 0
    });

    this.peer.on('open', () => {
      if (onReady) onReady(this.roomCode);
    });

    this.peer.on('connection', (conn) => {
      // Only accept one opponent
      if (this.conn && this.conn.open) {
        conn.close();
        return;
      }
      this.setupConnection(conn);
    });

    this.peer.on('error', (err) => {
      if (err.type === 'unavailable-id') {
        // Collision, retry with a fresh code
        this.createRoom(onReady, onError);
        return;
      }
      if (onError) onError(err.message || 'Could not create room.');
    });
  }

  joinRoom(code, onConnected, onError) {
    this.disconnect();
    try {
      this.checkPeerAvailable();
    } catch (e) {
      if (onError) onError(e.message);
      return;
    }

    const cleanCode = (code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (cleanCode.length < 4) {
      if (onError) onError('Enter a valid 4-character room code.');
      return;
    }

    this.isHost = false;
    this.roomCode = cleanCode;
    const targetPeerId = this.prefix + cleanCode;

    this.peer = new Peer(undefined, { debug: 0 });

    let settled = false;
    const timeout = setTimeout(() => {
      if (!settled) {
        settled = true;
        this.disconnect();
        if (onError) onError('Room not found or timed out. Check the code!');
      }
    }, 10000);

    this.peer.on('open', () => {
      const conn = this.peer.connect(targetPeerId, { reliable: true });
      this.setupConnection(conn, () => {
        if (!settled) {
          settled = true;
          clearTimeout(timeout);
          if (onConnected) onConnected(cleanCode);
        }
      });
    });

    this.peer.on('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timeout);
        const msg = err.type === 'peer-unavailable'
          ? `Room "${cleanCode}" not found. Make sure the host is waiting!`
          : (err.message || 'Connection error.');
        if (onError) onError(msg);
      }
    });
  }

  setupConnection(conn, onOpenCb) {
    this.conn = conn;

    conn.on('open', () => {
      this.connected = true;
      if (onOpenCb) onOpenCb();
      if (this.handlers.onConnect) this.handlers.onConnect(this.isHost);
    });

    conn.on('data', (data) => {
      if (this.handlers.onMessage) this.handlers.onMessage(data);
    });

    conn.on('close', () => {
      this.connected = false;
      if (this.handlers.onDisconnect) this.handlers.onDisconnect();
    });

    conn.on('error', () => {
      this.connected = false;
      if (this.handlers.onDisconnect) this.handlers.onDisconnect();
    });
  }

  send(payload) {
    if (this.conn && this.conn.open) {
      this.conn.send(payload);
    }
  }

  disconnect() {
    this.connected = false;
    if (this.conn) {
      try { this.conn.close(); } catch (_) {}
      this.conn = null;
    }
    if (this.peer) {
      try { this.peer.destroy(); } catch (_) {}
      this.peer = null;
    }
    this.roomCode = null;
  }
}

window.DuelNetwork = DuelNetwork;
