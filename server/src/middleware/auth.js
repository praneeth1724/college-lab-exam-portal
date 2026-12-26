const jwt = require('jsonwebtoken');
const { getClientIp } = require('../utils/network');
const { computeEffectiveBatchStatus } = require('../utils/batchLogic');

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
      const payload = jwt.verify(token, config.JWT_SECRET);
      if (payload.role !== 'admin') {
        return res.status(403).json({ error: 'Examiner privileges required.' });
      }
      const admin = db
        .prepare('SELECT id, username, created_at FROM admins WHERE id = ?')
        .get(payload.adminId);
      if (!admin) {
        return res.status(401).json({ error: 'Examiner account no longer exists.' });
      }
      req.admin = admin;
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
      const payload = jwt.verify(token, config.JWT_SECRET);
      if (payload.role !== 'student') {
        return res.status(403).json({ error: 'Student session required.' });
      }
      const session = db
        .prepare('SELECT * FROM student_sessions WHERE id = ? AND batch_id = ? AND reg_number = ?')
        .get(payload.sessionId, payload.batchId, payload.regNumber);

      if (!session) {
        return res.status(401).json({ error: 'Exam session not found. Please log in again.' });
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

      // Update heartbeat opportunistically
      db.prepare('UPDATE student_sessions SET last_seen_at = ? WHERE id = ?').run(
        new Date().toISOString(),
        session.id
      );

      req.session = session;
      req.batch = batch;
      req.batchEffectiveStatus = computeEffectiveBatchStatus(batch);
      req.rosterStudent = rosterStudent || null;
      req.student = {
        reg_number: session.reg_number,
        full_name: rosterStudent?.full_name || '',
        roll_no: rosterStudent?.roll_no || '',
        section: rosterStudent?.section || '',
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
        const payload = jwt.verify(adminToken, config.JWT_SECRET);
        if (payload.role === 'admin') {
          const admin = db
            .prepare('SELECT id, username FROM admins WHERE id = ?')
            .get(payload.adminId);
          if (admin) {
            req.admin = admin;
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
