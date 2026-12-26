const { Server } = require('socket.io');
const jwt = require('jsonwebtoken');
const { getSocketIp, isOriginAllowed } = require('./utils/network');

function parseCookies(cookieHeader) {
  const result = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return result;
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx === -1) continue;
    const key = pair.slice(0, idx).trim();
    const value = pair.slice(idx + 1).trim();
    try {
      result[key] = decodeURIComponent(value);
    } catch {
      result[key] = value;
    }
  }
  return result;
}

function attachSocketServer(httpServer, db, config) {
  const io = new Server(httpServer, {
    cors: {
      origin: false, // Same-origin only; explicit check below handles ALLOWED_ORIGINS
      credentials: true,
    },
    allowRequest: (req, callback) => {
      const origin = req.headers.origin;
      const host = req.headers.host;
      if (isOriginAllowed(origin, host, config.ALLOWED_ORIGINS)) {
        return callback(null, true);
      }
      return callback('Cross-origin WebSocket connection rejected', false);
    },
    transports: ['websocket', 'polling'],
  });

  const sessionSocketCounts = new Map();

  function emitMonitorUpdate(batchId, payload = {}) {
    io.to('admin').emit('monitor:update', {
      batchId: Number(batchId),
      timestamp: new Date().toISOString(),
      ...payload,
    });
  }

  function emitBatchUpdated(batchPublic) {
    if (!batchPublic) return;
    io.to('admin').emit('batch:updated', batchPublic);
    io.to(`batch:${batchPublic.id}`).emit('batch:updated', batchPublic);
  }

  function emitSessionUnlocked(sessionId, batchId, regNumber) {
    io.to(`session:${sessionId}`).emit('session:unlocked', {
      sessionId,
      batchId,
      regNumber,
      message: 'Your terminal session was unlocked by the Examiner. Please sign in again.',
    });
    // Force disconnect sockets belonging to the unlocked terminal session
    io.in(`session:${sessionId}`).disconnectSockets(true);
    emitMonitorUpdate(batchId, { type: 'session_unlocked', regNumber });
  }

  io.use((socket, next) => {
    const cookies = parseCookies(socket.handshake.headers?.cookie);
    const authToken = socket.handshake.auth?.token;
    const requestedRole = socket.handshake.auth?.role;

    const tryAdmin = (tok) => {
      if (!tok) return false;
      try {
        const payload = jwt.verify(tok, config.ADMIN_JWT_SECRET, {
          algorithms: ['HS256'],
          issuer: config.JWT_ISSUER,
          audience: 'admin',
        });
        if (payload.role === 'admin') {
          const admin = db
            .prepare('SELECT id, username, token_version FROM admins WHERE id = ?')
            .get(payload.adminId);
          if (admin && payload.tv === admin.token_version) {
            socket.data.role = 'admin';
            socket.data.admin = { id: admin.id, username: admin.username };
            return true;
          }
        }
      } catch {
        // invalid
      }
      return false;
    };

    const tryStudent = (tok) => {
      if (!tok) return false;
      try {
        const payload = jwt.verify(tok, config.STUDENT_JWT_SECRET, {
          algorithms: ['HS256'],
          issuer: config.JWT_ISSUER,
          audience: 'student',
        });
        if (payload.role === 'student') {
          const session = db
            .prepare('SELECT * FROM student_sessions WHERE id = ? AND batch_id = ? AND reg_number = ?')
            .get(payload.sessionId, payload.batchId, payload.regNumber);
          const ip = getSocketIp(socket);
          if (
            session &&
            session.bound_ip &&
            session.bound_ip === ip &&
            payload.tv === session.token_version
          ) {
            socket.data.role = 'student';
            socket.data.sessionId = session.id;
            socket.data.batchId = session.batch_id;
            socket.data.regNumber = session.reg_number;
            return true;
          }
        }
      } catch {
        // invalid
      }
      return false;
    };

    if (requestedRole === 'admin' && tryAdmin(authToken || cookies.admin_token)) {
      return next();
    }
    if (requestedRole === 'student' && tryStudent(authToken || cookies.student_token)) {
      return next();
    }
    if (tryAdmin(cookies.admin_token) || tryStudent(cookies.student_token)) {
      return next();
    }
    return next(new Error('Unauthorized socket connection'));
  });

  io.on('connection', (socket) => {
    if (socket.data.role === 'admin') {
      socket.join('admin');
      return;
    }

    if (socket.data.role === 'student') {
      const { sessionId, batchId, regNumber } = socket.data;
      socket.join(`batch:${batchId}`);
      socket.join(`session:${sessionId}`);

      const prevCount = sessionSocketCounts.get(sessionId) || 0;
      sessionSocketCounts.set(sessionId, prevCount + 1);

      const now = new Date().toISOString();
      db.prepare('UPDATE student_sessions SET is_online = 1, last_seen_at = ? WHERE id = ?').run(
        now,
        sessionId
      );
      if (prevCount === 0) {
        emitMonitorUpdate(batchId, { type: 'student_online', regNumber });
      }

      socket.on('disconnect', () => {
        const current = (sessionSocketCounts.get(sessionId) || 1) - 1;
        if (current <= 0) {
          sessionSocketCounts.delete(sessionId);
          db.prepare('UPDATE student_sessions SET is_online = 0, last_seen_at = ? WHERE id = ?').run(
            new Date().toISOString(),
            sessionId
          );
          emitMonitorUpdate(batchId, { type: 'student_offline', regNumber });
        } else {
          sessionSocketCounts.set(sessionId, current);
        }
      });
    }
  });

  return {
    io,
    emitMonitorUpdate,
    emitBatchUpdated,
    emitSessionUnlocked,
  };
}

module.exports = { attachSocketServer };
