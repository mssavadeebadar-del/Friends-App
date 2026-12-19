import crypto from 'node:crypto';
import { verifyToken, buildCallToken } from './store.mjs';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function encodeFrame(text) {
  const payload = Buffer.from(text, 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x81;
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function decodeFrames(buffer) {
  const messages = [];
  let offset = 0;
  while (offset + 2 <= buffer.length) {
    const byte1 = buffer[offset];
    const byte2 = buffer[offset + 1];
    const opcode = byte1 & 0x0f;
    const masked = (byte2 & 0x80) !== 0;
    let payloadLen = byte2 & 0x7f;
    let headerLen = 2;

    if (payloadLen === 126) {
      if (offset + 4 > buffer.length) break;
      payloadLen = buffer.readUInt16BE(offset + 2);
      headerLen = 4;
    } else if (payloadLen === 127) {
      if (offset + 10 > buffer.length) break;
      payloadLen = Number(buffer.readBigUInt64BE(offset + 2));
      headerLen = 10;
    }

    const maskLen = masked ? 4 : 0;
    if (offset + headerLen + maskLen + payloadLen > buffer.length) break;

    let payload = buffer.subarray(offset + headerLen + maskLen, offset + headerLen + maskLen + payloadLen);
    if (masked) {
      const mask = buffer.subarray(offset + headerLen, offset + headerLen + 4);
      const unmasked = Buffer.alloc(payloadLen);
      for (let i = 0; i < payloadLen; i++) {
        unmasked[i] = payload[i] ^ mask[i % 4];
      }
      payload = unmasked;
    }

    offset += headerLen + maskLen + payloadLen;

    if (opcode === 0x8) {
      messages.push({ type: 'close' });
    } else if (opcode === 0x1) {
      messages.push({ type: 'text', data: payload.toString('utf8') });
    } else if (opcode === 0x9) {
      messages.push({ type: 'ping' });
    }
  }
  return { messages, remaining: buffer.subarray(offset) };
}

export function attachWebSocketServer(server, store) {
  const clients = new Map(); // userId -> Set<socket>

  function send(socket, obj) {
    if (socket.destroyed || !socket.writable) return;
    socket.write(encodeFrame(JSON.stringify(obj)));
  }

  function sendToUser(userId, obj) {
    const sockets = clients.get(userId);
    if (!sockets) return;
    for (const sock of sockets) send(sock, obj);
  }

  function pairRandomUsers() {
    while (store.randomQueue.length >= 2) {
      const first = store.randomQueue.shift();
      const firstUser = store.users.get(first.userId);
      if (!firstUser || firstUser.status !== 'active') continue;

      const blockedByFirst = store.blocks.get(first.userId) || new Set();
      let matchIdx = -1;
      for (let i = 0; i < store.randomQueue.length; i++) {
        const cand = store.randomQueue[i];
        const candUser = store.users.get(cand.userId);
        if (!candUser || candUser.status !== 'active' || cand.userId === first.userId) continue;
        const blockedByCand = store.blocks.get(cand.userId) || new Set();
        if (!blockedByFirst.has(cand.userId) && !blockedByCand.has(first.userId)) {
          matchIdx = i;
          break;
        }
      }

      if (matchIdx === -1) {
        store.randomQueue.unshift(first);
        break;
      }

      const [second] = store.randomQueue.splice(matchIdx, 1);
      const roomId = store.nextId('room-rnd');
      const startedAt = new Date().toISOString();

      // Strictly AUDIO ONLY for random friends
      const tokA = buildCallToken({
        callScope: 'random_friend',
        mediaMode: 'audio',
        roomId,
        userId: first.userId,
        peerId: second.userId,
      });
      const tokB = buildCallToken({
        callScope: 'random_friend',
        mediaMode: 'audio',
        roomId,
        userId: second.userId,
        peerId: first.userId,
      });

      store.activeRandomCalls.set(first.userId, {
        roomId,
        peerId: second.userId,
        peerName: second.displayName,
        callScope: 'random_friend',
        mediaMode: 'audio',
        canPublishVideo: false,
        startedAt,
      });
      store.activeRandomCalls.set(second.userId, {
        roomId,
        peerId: first.userId,
        peerName: first.displayName,
        callScope: 'random_friend',
        mediaMode: 'audio',
        canPublishVideo: false,
        startedAt,
      });
      store.callLogs.push({
        id: store.nextId('call'),
        callScope: 'random_friend',
        mediaMode: 'audio',
        callerId: first.userId,
        calleeId: second.userId,
        startedAt,
      });

      sendToUser(first.userId, {
        event: 'random_matched',
        roomId,
        peerName: second.displayName,
        peerId: second.userId,
        callToken: tokA,
      });
      sendToUser(second.userId, {
        event: 'random_matched',
        roomId,
        peerName: first.displayName,
        peerId: first.userId,
        callToken: tokB,
      });
    }
  }

  server.on('upgrade', (req, socket) => {
    const key = req.headers['sec-websocket-key'];
    if (!key) {
      socket.destroy();
      return;
    }
    const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
    socket.write(
      [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${accept}`,
        '',
        '',
      ].join('\r\n')
    );

    const url = new URL(req.url, 'http://localhost');
    const token = url.searchParams.get('token');
    const auth = verifyToken(token);
    const user = auth ? store.users.get(auth.userId) : null;

    if (!user || user.status !== 'active') {
      send(socket, { event: 'error', message: 'Unauthorized WebSocket connection' });
      socket.end();
      return;
    }

    if (!clients.has(user.id)) clients.set(user.id, new Set());
    clients.get(user.id).add(socket);
    send(socket, { event: 'connected', userId: user.id, role: user.role });

    let buf = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      const { messages, remaining } = decodeFrames(buf);
      buf = remaining;
      for (const msg of messages) {
        if (msg.type === 'close') {
          socket.end();
          return;
        }
        if (msg.type === 'ping') {
          send(socket, { event: 'pong' });
          continue;
        }
        if (msg.type !== 'text') continue;
        try {
          const data = JSON.parse(msg.data);
          if (data.action === 'join_random_queue') {
            if (!store.randomQueue.some((q) => q.userId === user.id)) {
              store.randomQueue.push({
                userId: user.id,
                displayName: user.displayName,
                joinedAt: new Date().toISOString(),
              });
            }
            send(socket, { event: 'queue_joined', mediaMode: 'audio', canPublishVideo: false });
            pairRandomUsers();
          } else if (data.action === 'leave_random_queue') {
            store.randomQueue = store.randomQueue.filter((q) => q.userId !== user.id);
            send(socket, { event: 'queue_left' });
          } else if (data.action === 'end_call') {
            const active = store.activeRandomCalls.get(user.id);
            if (active) {
              store.activeRandomCalls.delete(user.id);
              store.activeRandomCalls.delete(active.peerId);
              sendToUser(active.peerId, { event: 'call_ended', by: user.id });
              send(socket, { event: 'call_ended', by: user.id });
            }
          }
        } catch {
          send(socket, { event: 'error', message: 'Invalid WebSocket JSON payload' });
        }
      }
    });

    const cleanup = () => {
      const set = clients.get(user.id);
      if (set) {
        set.delete(socket);
        if (set.size === 0) clients.delete(user.id);
      }
      store.randomQueue = store.randomQueue.filter((q) => q.userId !== user.id);
    };
    socket.on('close', cleanup);
    socket.on('error', cleanup);
  });

  return { sendToUser, pairRandomUsers };
}
