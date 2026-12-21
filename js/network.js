/* ==========================================================================
   SF6 FRAME DUEL — Zero-Dependency Native WebSocket MQTT 3.1.1 Multiplayer
   Connects directly over wss://broker.hivemq.com:8884/mqtt using native
   browser WebSocket + TextEncoder/TextDecoder (no external CDN libraries,
   no WebRTC NAT timeouts, works across Desktop, iOS Safari & Android 4G/5G).
   ========================================================================== */

(function () {
  const enc = new TextEncoder();
  const dec = new TextDecoder('utf-8');

  function encodeRemainingLength(len) {
    const out = [];
    do {
      let b = len % 128;
      len = Math.floor(len / 128);
      if (len > 0) b |= 128;
      out.push(b);
    } while (len > 0);
    return out;
  }

  function encodeUtf8Str(str) {
    const bytes = enc.encode(str);
    return new Uint8Array([(bytes.length >> 8) & 0xff, bytes.length & 0xff, ...bytes]);
  }

  function concatBytes(arrays) {
    let total = 0;
    for (const a of arrays) total += a.length;
    const out = new Uint8Array(total);
    let offset = 0;
    for (const a of arrays) {
      out.set(a, offset);
      offset += a.length;
    }
    return out;
  }

  class TinyMqttClient {
    constructor(url, clientId) {
      this.url = url;
      this.clientId = clientId;
      this.ws = null;
      this.packetId = 1;
      this.isConnected = false;
      this.closedByUser = false;
      this.subscriptions = new Set();
      this.pingTimer = null;
      this.reconnectTimer = null;
      this.rxBuf = new Uint8Array(0);
      this.onConnect = null;
      this.onMessage = null;
      this.onError = null;
    }

    connect() {
      this.closedByUser = false;
      this.rxBuf = new Uint8Array(0);
      try {
        this.ws = new WebSocket(this.url, 'mqtt');
      } catch (e) {
        if (this.onError) this.onError(e);
        return;
      }
      this.ws.binaryType = 'arraybuffer';

      this.ws.onopen = () => {
        // MQTT 3.1.1 CONNECT: protocol "MQTT", level 4, cleanSession=1, keepAlive=30s
        const vh = new Uint8Array([0x00, 0x04, 0x4d, 0x51, 0x54, 0x54, 0x04, 0x02, 0x00, 0x1e]);
        const pl = encodeUtf8Str(this.clientId);
        const rem = encodeRemainingLength(vh.length + pl.length);
        const pkt = concatBytes([new Uint8Array([0x10, ...rem]), vh, pl]);
        this.ws.send(pkt);
      };

      this.ws.onmessage = (ev) => {
        if (!(ev.data instanceof ArrayBuffer)) return;
        const chunk = new Uint8Array(ev.data);
        this.rxBuf = concatBytes([this.rxBuf, chunk]);
        this.processBuffer();
      };

      this.ws.onerror = () => {
        if (!this.isConnected && this.onError) this.onError(new Error('WebSocket error'));
      };

      this.ws.onclose = () => {
        this.isConnected = false;
        this.stopPing();
        if (!this.closedByUser) {
          this.reconnectTimer = setTimeout(() => {
            if (!this.closedByUser) this.connect();
          }, 1800);
        }
      };
    }

    processBuffer() {
      while (this.rxBuf.length >= 2) {
        const header = this.rxBuf[0];
        let multiplier = 1;
        let remLen = 0;
        let idx = 1;
        let hasLen = false;

        while (idx < this.rxBuf.length && idx <= 4) {
          const byte = this.rxBuf[idx++];
          remLen += (byte & 127) * multiplier;
          multiplier *= 128;
          if ((byte & 128) === 0) {
            hasLen = true;
            break;
          }
        }
        if (!hasLen) return; // wait for more bytes

        const totalLen = idx + remLen;
        if (this.rxBuf.length < totalLen) return; // wait for full packet

        const body = this.rxBuf.subarray(idx, totalLen);
        this.rxBuf = this.rxBuf.slice(totalLen);

        const pktType = header >> 4;
        if (pktType === 2) {
          // CONNACK
          if (body.length >= 2 && body[1] === 0) {
            this.isConnected = true;
            this.startPing();
            // Re-subscribe any active topics on reconnect
            for (const t of this.subscriptions) this.sendSubscribe(t);
            if (this.onConnect) this.onConnect();
          } else if (this.onError) {
            this.onError(new Error('MQTT CONNACK refused'));
          }
        } else if (pktType === 3) {
          // PUBLISH
          const qos = (header >> 1) & 0x03;
          if (body.length < 2) continue;
          const topicLen = (body[0] << 8) | body[1];
          const topic = dec.decode(body.subarray(2, 2 + topicLen));
          let payloadOffset = 2 + topicLen;
          if (qos > 0) {
            // Read packet ID and send PUBACK for QoS 1
            const pidHi = body[payloadOffset];
            const pidLo = body[payloadOffset + 1];
            payloadOffset += 2;
            if (qos === 1 && this.ws && this.ws.readyState === 1) {
              this.ws.send(new Uint8Array([0x40, 0x02, pidHi, pidLo]));
            }
          }
          const payloadStr = dec.decode(body.subarray(payloadOffset));
          if (this.onMessage) this.onMessage(topic, payloadStr);
        }
      }
    }

    subscribe(topic) {
      this.subscriptions.add(topic);
      if (this.isConnected) this.sendSubscribe(topic);
    }

    sendSubscribe(topic) {
      if (!this.ws || this.ws.readyState !== 1) return;
      const pid = this.packetId++ & 0xffff || 1;
      const pidBytes = new Uint8Array([(pid >> 8) & 0xff, pid & 0xff]);
      const topicBytes = encodeUtf8Str(topic);
      const body = concatBytes([pidBytes, topicBytes, new Uint8Array([0x00])]); // QoS 0
      const rem = encodeRemainingLength(body.length);
      this.ws.send(concatBytes([new Uint8Array([0x82, ...rem]), body]));
    }

    publish(topic, text) {
      if (!this.ws || this.ws.readyState !== 1 || !this.isConnected) return false;
      const topicBytes = encodeUtf8Str(topic);
      const payloadBytes = enc.encode(text);
      const body = concatBytes([topicBytes, payloadBytes]);
      const rem = encodeRemainingLength(body.length);
      this.ws.send(concatBytes([new Uint8Array([0x30, ...rem]), body])); // QoS 0, fast & clean
      return true;
    }

    startPing() {
      this.stopPing();
      this.pingTimer = setInterval(() => {
        if (this.ws && this.ws.readyState === 1) {
          this.ws.send(new Uint8Array([0xc0, 0x00])); // PINGREQ
        }
      }, 22000);
    }

    stopPing() {
      if (this.pingTimer) {
        clearInterval(this.pingTimer);
        this.pingTimer = null;
      }
    }

    close() {
      this.closedByUser = true;
      this.isConnected = false;
      this.stopPing();
      if (this.reconnectTimer) {
        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = null;
      }
      if (this.ws) {
        try { this.ws.close(); } catch (_) {}
        this.ws = null;
      }
    }
  }

  class DuelNetwork {
    constructor(handlers) {
      this.handlers = handlers || {};
      this.client = null;
      this.isHost = false;
      this.roomCode = null;
      this.connected = false;
      this.myId = 'u_' + Math.random().toString(36).slice(2, 10);
      this.peerId = null;
      this.topicPrefix = 'sf6fd/v4/';
      this.joinRetryHandle = null;
      this.joinTimeoutHandle = null;
      this.hostBeaconHandle = null;
      this.seenMsgIds = new Set();

      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && this.client && !this.client.isConnected && !this.client.closedByUser) {
          this.client.connect();
        }
      });

      window.addEventListener('beforeunload', () => {
        if (this.connected && this.client && this.client.isConnected) {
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

    getRoomTopic(code) {
      return `${this.topicPrefix}${code}`;
    }

    connectBroker(onOpen, onError) {
      const clientId = `sf6_${this.myId}_${Date.now().toString(36)}`;
      const client = new TinyMqttClient('wss://broker.hivemq.com:8884/mqtt', clientId);
      this.client = client;

      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          client.close();
          if (onError) onError('Could not reach relay server (wss://broker.hivemq.com:8884). Check network/firewall.');
        }
      }, 9000);

      client.onConnect = () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          if (onOpen) onOpen(client);
        }
      };

      client.onMessage = (_topic, payloadStr) => {
        try {
          const msg = JSON.parse(payloadStr);
          this.handleIncoming(msg);
        } catch (_) {}
      };

      client.onError = () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          client.close();
          if (onError) onError('Relay WebSocket blocked or offline. Try switching Wi-Fi / mobile data.');
        }
      };

      client.connect();
    }

    createRoom(onReady, onError) {
      this.disconnect();
      this.isHost = true;
      this.roomCode = this.generateCode();
      this.peerId = null;

      this.connectBroker((client) => {
        const topic = this.getRoomTopic(this.roomCode);
        client.subscribe(topic);
        // Broadcast lightweight HOST_READY beacon every 2.5s while waiting so joining guests immediately detect the room
        this.hostBeaconHandle = setInterval(() => {
          if (!this.connected && this.client && this.client.isConnected) {
            this.publishRaw({ _sys: 'HOST_READY', from: this.myId });
          }
        }, 2500);
        if (onReady) onReady(this.roomCode);
      }, onError);
    }

    joinRoom(code, onConnected, onError, onStatus) {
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

      if (onStatus) onStatus('Connecting to relay...');

      this.connectBroker((client) => {
        const topic = this.getRoomTopic(this.roomCode);
        client.subscribe(topic);
        if (onStatus) onStatus(`Relay connected! Searching for room ${cleanCode}...`);

        let tries = 0;
        const sendJoin = () => {
          tries++;
          this.publishRaw({ _sys: 'JOIN', from: this.myId });
          if (onStatus && !this.connected) {
            onStatus(`Pinging room ${cleanCode} (${tries})...`);
          }
        };

        // Small 200ms pause after subscribe so SUBACK settles on broker
        setTimeout(sendJoin, 200);
        this.joinRetryHandle = setInterval(sendJoin, 1100);

        this.joinTimeoutHandle = setTimeout(() => {
          if (!this.connected) {
            this.disconnect();
            if (onError) onError(`Room "${cleanCode}" did not respond. Make sure both devices are refreshed to v4 and the host is waiting!`);
          }
        }, 14000);
      }, onError);
    }

    handleIncoming(msg) {
      if (!msg || msg.from === this.myId) return;

      if (msg._mid) {
        if (this.seenMsgIds.has(msg._mid)) return;
        this.seenMsgIds.add(msg._mid);
        if (this.seenMsgIds.size > 300) {
          const first = this.seenMsgIds.values().next().value;
          this.seenMsgIds.delete(first);
        }
      }

      if (msg._sys === 'HOST_READY' && !this.isHost && !this.connected) {
        // Host is alive! Immediately ping JOIN
        this.publishRaw({ _sys: 'JOIN', from: this.myId });
        return;
      }

      if (msg._sys === 'JOIN' && this.isHost) {
        if (this.peerId && this.peerId !== msg.from) return;
        const isNew = !this.connected;
        this.peerId = msg.from;
        this.connected = true;
        this.clearHostBeacon();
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

      if (msg.data && this.handlers.onMessage) {
        this.handlers.onMessage(msg.data);
      }
    }

    publishRaw(obj) {
      if (!this.client || !this.roomCode) return;
      this.client.publish(this.getRoomTopic(this.roomCode), JSON.stringify(obj));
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

    clearHostBeacon() {
      if (this.hostBeaconHandle) {
        clearInterval(this.hostBeaconHandle);
        this.hostBeaconHandle = null;
      }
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
      this.clearHostBeacon();
      if (this.connected && this.client && this.client.isConnected) {
        this.publishRaw({ _sys: 'BYE', from: this.myId });
      }
      this.connected = false;
      this.peerId = null;
      this.seenMsgIds.clear();
      if (this.client) {
        this.client.close();
        this.client = null;
      }
      this.roomCode = null;
    }
  }

  window.DuelNetwork = DuelNetwork;
})();
