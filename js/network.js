/* ==========================================================================
   SF6 FRAME DUEL — Online Room-Code Multiplayer (MQTT over WSS)
   Uses WebSockets over TLS (port 8884) instead of raw WebRTC P2P so
   Desktop <-> Phone (4G/5G CGNAT, iOS Safari, Android Chrome) connects
   reliably in <500ms with zero NAT traversal timeouts.
   ========================================================================== */

class DuelNetwork {
  constructor(handlers) {
    this.handlers = handlers || {};
    this.client = null;
    this.isHost = false;
    this.roomCode = null;
    this.connected = false;
    this.myId = 'u_' + Math.random().toString(36).slice(2, 10);
    this.peerId = null;
    this.topicPrefix = 'sf6fd/v2/';
    this.joinRetryHandle = null;
    this.joinTimeoutHandle = null;
    this.seenMsgIds = new Set();

    // Reconnect smoothly when a phone wakes up from switching apps
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && this.client && !this.client.connected) {
        try { this.client.reconnect(); } catch (_) {}
      }
    });

    window.addEventListener('beforeunload', () => {
      if (this.connected && this.client && this.client.connected) {
        this.publishRaw({ _sys: 'BYE', from: this.myId });
      }
    });
  }

  generateCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    for (let i = 0; i < 4; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
    return code;
  }

  getTopics(code) {
    const base = `${this.topicPrefix}${code}`;
    return {
      toHost: `${base}/c2h`,
      toGuest: `${base}/h2c`
    };
  }

  connectBroker(onOpen, onError) {
    if (typeof mqtt === 'undefined') {
      if (onError) onError('Network library failed to load. Refresh the page and check your connection.');
      return;
    }

    const brokers = [
      'wss://broker.hivemq.com:8884/mqtt',
      'wss://broker.emqx.io:8084/mqtt'
    ];

    let settled = false;
    const brokerUrl = brokers[0];

    const client = mqtt.connect(brokerUrl, {
      clientId: `sf6fd_${this.myId}_${Date.now().toString(36)}`,
      clean: true,
      connectTimeout: 8000,
      reconnectPeriod: 2000,
      keepalive: 30
    });

    this.client = client;

    const connectTimer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try { client.end(true); } catch (_) {}
        if (onError) onError('Could not reach multiplayer relay server. Check your internet connection.');
      }
    }, 9000);

    client.on('connect', () => {
      if (!settled) {
        settled = true;
        clearTimeout(connectTimer);
        if (onOpen) onOpen(client);
      } else if (this.roomCode) {
        // Re-subscribe after a mobile sleep/reconnect
        const t = this.getTopics(this.roomCode);
        const subTopic = this.isHost ? t.toHost : t.toGuest;
        client.subscribe(subTopic, { qos: 1 });
      }
    });

    client.on('message', (_topic, payloadBuf) => {
      try {
        const msg = JSON.parse(payloadBuf.toString());
        this.handleIncoming(msg);
      } catch (_) {}
    });

    client.on('error', () => {
      // Let reconnect or timeout handle transient errors cleanly
    });
  }

  createRoom(onReady, onError) {
    this.disconnect();
    this.isHost = true;
    this.roomCode = this.generateCode();
    this.peerId = null;

    this.connectBroker((client) => {
      const t = this.getTopics(this.roomCode);
      client.subscribe(t.toHost, { qos: 1 }, (err) => {
        if (err) {
          if (onError) onError('Failed to open room channel.');
          return;
        }
        if (onReady) onReady(this.roomCode);
      });
    }, onError);
  }

  joinRoom(code, onConnected, onError) {
    this.disconnect();
    const cleanCode = (code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (cleanCode.length < 4) {
      if (onError) onError('Enter a valid 4-character room code.');
      return;
    }

    this.isHost = false;
    this.roomCode = cleanCode;
    this.peerId = null;
    this._onJoinConnected = onConnected;

    this.connectBroker((client) => {
      const t = this.getTopics(this.roomCode);
      client.subscribe(t.toGuest, { qos: 1 }, (err) => {
        if (err) {
          if (onError) onError('Failed to join room channel.');
          return;
        }

        // Send JOIN handshake immediately, then retry every 1.2s until host responds
        const sendJoin = () => {
          this.publishRaw({ _sys: 'JOIN', from: this.myId });
        };
        sendJoin();
        this.joinRetryHandle = setInterval(sendJoin, 1200);

        this.joinTimeoutHandle = setTimeout(() => {
          if (!this.connected) {
            this.disconnect();
            if (onError) onError(`Room "${cleanCode}" not found. Make sure the host has the waiting screen open!`);
          }
        }, 12000);
      });
    }, onError);
  }

  handleIncoming(msg) {
    if (!msg || msg.from === this.myId) return;

    // Deduplicate QoS 1 redeliveries
    if (msg._mid) {
      if (this.seenMsgIds.has(msg._mid)) return;
      this.seenMsgIds.add(msg._mid);
      if (this.seenMsgIds.size > 300) {
        const first = this.seenMsgIds.values().next().value;
        this.seenMsgIds.delete(first);
      }
    }

    if (msg._sys === 'JOIN' && this.isHost) {
      // Accept first guest (or same guest retrying)
      if (this.peerId && this.peerId !== msg.from) return;
      const isNew = !this.connected;
      this.peerId = msg.from;
      this.connected = true;
      this.publishRaw({ _sys: 'WELCOME', from: this.myId, to: msg.from });
      if (isNew && this.handlers.onConnect) {
        this.handlers.onConnect(true);
      }
      return;
    }

    if (msg._sys === 'WELCOME' && !this.isHost) {
      if (msg.to && msg.to !== this.myId) return;
      if (!this.connected) {
        this.connected = true;
        this.peerId = msg.from;
        this.clearJoinTimers();
        if (this._onJoinConnected) {
          this._onJoinConnected(this.roomCode);
          this._onJoinConnected = null;
        }
        if (this.handlers.onConnect) {
          this.handlers.onConnect(false);
        }
      }
      return;
    }

    if (msg._sys === 'BYE') {
      if (this.peerId && msg.from !== this.peerId) return;
      this.connected = false;
      if (this.handlers.onDisconnect) this.handlers.onDisconnect();
      return;
    }

    // Normal game payload
    if (msg.data && this.handlers.onMessage) {
      this.handlers.onMessage(msg.data);
    }
  }

  publishRaw(obj) {
    if (!this.client || !this.roomCode) return;
    const t = this.getTopics(this.roomCode);
    const outTopic = this.isHost ? t.toGuest : t.toHost;
    try {
      this.client.publish(outTopic, JSON.stringify(obj), { qos: 1 });
    } catch (_) {}
  }

  send(payload) {
    if (!this.connected || !this.client || !this.roomCode) return;
    const mid = `${this.myId}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    this.publishRaw({
      _mid: mid,
      from: this.myId,
      data: payload
    });
  }

  clearJoinTimers() {
    if (this.joinRetryHandle) {
      clearInterval(this.joinRetryHandle);
      this.joinRetryHandle = null;
    }
    if (this.joinTimeoutHandle) {
      clearTimeout(this.joinTimeoutHandle);
      this.joinTimeoutHandle = null;
    }
  }

  disconnect() {
    this.clearJoinTimers();
    if (this.connected && this.client && this.client.connected) {
      this.publishRaw({ _sys: 'BYE', from: this.myId });
    }
    this.connected = false;
    this.peerId = null;
    this.seenMsgIds.clear();
    if (this.client) {
      try { this.client.end(true); } catch (_) {}
      this.client = null;
    }
    this.roomCode = null;
  }
}

window.DuelNetwork = DuelNetwork;
