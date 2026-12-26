const jwt = require('jsonwebtoken');
const { getClientIp } = require('../utils/network');
const { computeEffectiveBatchStatus } = require('../utils/batchLogic');

const HEARTBEAT_THROTTLE_MS = 30_000;

function extractToken(req, cookieName) {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }
  if (req.cookies && req.cookies[cookieName]) {
    return req.cookies[cookieName];
  }
  return null;
}

function createAuthMiddleware(db, config) {
  function requireAdmin(req, res, next) {
    const token = extractToken(req, 'admin_token');
    if (!token) {
      return res.status(401).json({ error: 'Examiner authentication required.' });
    }
    try {
      const payload = jwt.verify(token, config.ADMIN_JWT_SECRET, {
        algorithms: ['HS256'],
        issuer: config.JWT_ISSUER,
        audience: 'admin',
      });
      if (payload.role !== 'admin') {
        return res.status(403).json({ error: 'Examiner privileges required.' });
      }
      const admin = db
        .prepare('SELECT id, username, token_version, using_default_password, created_at FROM admins WHERE id = ?')
        .get(payload.adminId);
      if (!admin) {
        return res.status(401).json({ error: 'Examiner account no longer exists.' });
      }
      if (payload.tv !== admin.token_version) {
        return res.status(401).json({ error: 'Examiner session has been signed out. Please log in again.' });
      }
      req.admin = {
        id: admin.id,
        username: admin.username,
        using_default_password: Boolean(admin.using_default_password),
        created_at: admin.created_at,
      };
      return next();
    } catch {
      return res.status(401).json({ error: 'Invalid or expired examiner session.' });
    }
  }

  function requireStudent(req, res, next) {
    const token = extractToken(req, 'student_token');
    if (!token) {
      return res.status(401).json({ error: 'Student authentication required.' });
    }
    try {
      const payload = jwt.verify(token, config.STUDENT_JWT_SECRET, {
        algorithms: ['HS256'],
        issuer: config.JWT_ISSUER,
        audience: 'student',
      });
      if (payload.role !== 'student') {
        return res.status(403).json({ error: 'Student session required.' });
      }
      const session = db
        .prepare('SELECT * FROM student_sessions WHERE id = ? AND batch_id = ? AND reg_number = ?')
        .get(payload.sessionId, payload.batchId, payload.regNumber);

      if (!session) {
        return res.status(401).json({ error: 'Exam session not found. Please log in again.' });
      }

      if (payload.tv !== session.token_version) {
        return res.status(401).json({
          error: 'Your session was signed out or reset. Please sign in again.',
          code: 'SESSION_REVOKED',
        });
      }

      const clientIp = getClientIp(req);
      if (!session.bound_ip) {
        return res.status(401).json({
          error: 'Your terminal session was unlocked by the Examiner. Please sign in again.',
          code: 'SESSION_UNLOCKED',
        });
      }
      if (session.bound_ip !== clientIp) {
        return res.status(403).json({
          error:
            'This Registration Number is already active on another lab terminal. Contact the Examiner to unlock.',
          code: 'IP_MISMATCH',
        });
      }

      const batch = db.prepare('SELECT * FROM exam_batches WHERE id = ?').get(session.batch_id);
      if (!batch) {
        return res.status(404).json({ error: 'Assigned examination batch no longer exists.' });
      }

      const rosterStudent = db
        .prepare('SELECT reg_number, roll_no, full_name, section FROM students WHERE reg_number = ?')
        .get(session.reg_number);

      // Throttle last_seen_at writes to avoid WAL write amplification on media Range chunks
      const nowMs = Date.now();
      const lastSeenMs = Date.parse(session.last_seen_at);
      if (isNaN(lastSeenMs) || nowMs - lastSeenMs > HEARTBEAT_THROTTLE_MS) {
        db.prepare('UPDATE student_sessions SET last_seen_at = ? WHERE id = ?').run(
          new Date(nowMs).toISOString(),
          session.id
        );
      }

      req.session = session;
      req.tokenVersion = session.token_version;
      req.batch = batch;
      req.batchEffectiveStatus = computeEffectiveBatchStatus(batch, nowMs);
      req.rosterStudent = rosterStudent || null;
      req.student = {
        reg_number: session.reg_number,
        full_name: rosterStudent?.full_name || session.student_name_snapshot || '',
        roll_no: rosterStudent?.roll_no || session.roll_no_snapshot || '',
        section: rosterStudent?.section || session.section_snapshot || '',
        bound_ip: session.bound_ip,
        batch_id: batch.id,
        session_id: session.id,
      };
      return next();
    } catch {
      return res.status(401).json({ error: 'Invalid or expired student session.' });
    }
  }

  function optionalAdminOrStudent(req, res, next) {
    const adminToken = extractToken(req, 'admin_token');
    if (adminToken) {
      try {
        const payload = jwt.verify(adminToken, config.ADMIN_JWT_SECRET, {
          algorithms: ['HS256'],
          issuer: config.JWT_ISSUER,
          audience: 'admin',
        });
        if (payload.role === 'admin') {
          const admin = db
            .prepare('SELECT id, username, token_version FROM admins WHERE id = ?')
            .get(payload.adminId);
          if (admin && payload.tv === admin.token_version) {
            req.admin = { id: admin.id, username: admin.username };
            return next();
          }
        }
      } catch {
        // Fall through to student check
      }
    }

    const studentToken = extractToken(req, 'student_token');
    if (studentToken) {
      return requireStudent(req, res, next);
    }

    return res.status(401).json({ error: 'Authentication required.' });
  }

  return { requireAdmin, requireStudent, optionalAdminOrStudent, extractToken };
}

module.exports = { createAuthMiddleware, extractToken };
