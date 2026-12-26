const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { getClientIp } = require('../utils/network');
const {
  buildRegPrefixRegex,
  normalizeRegNumber,
  computeEffectiveBatchStatus,
  serializeBatchPublic,
  resolveCurrentStudentBatch,
  matchesBatchRange,
} = require('../utils/batchLogic');

function cookieOptions(config, maxAgeMs) {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.COOKIE_SECURE,
    path: '/',
    maxAge: maxAgeMs,
  };
}

function createAuthRouter(db, config, authMiddleware, socketApi) {
  const router = express.Router();

  // ---- Admin / Examiner Auth ----
  router.post('/admin/login', (req, res) => {
    const username = String(req.body?.username || '').trim();
    const password = String(req.body?.password || '');

    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password are required.' });
    }

    const admin = db.prepare('SELECT * FROM admins WHERE username = ?').get(username);
    if (!admin || !bcrypt.compareSync(password, admin.password_hash)) {
      return res.status(401).json({ error: 'Invalid Examiner username or password.' });
    }

    const token = jwt.sign(
      { role: 'admin', adminId: admin.id, username: admin.username },
      config.JWT_SECRET,
      { expiresIn: '16h' }
    );

    res.cookie('admin_token', token, cookieOptions(config, 16 * 60 * 60 * 1000));
    return res.json({
      token,
      admin: {
        id: admin.id,
        username: admin.username,
        created_at: admin.created_at,
      },
    });
  });

  router.post('/admin/logout', (req, res) => {
    res.clearCookie('admin_token', { path: '/' });
    return res.json({ ok: true });
  });

  router.get('/admin/me', authMiddleware.requireAdmin, (req, res) => {
    return res.json({ admin: req.admin });
  });

  // ---- Student Auth ----
  router.post('/student/login', (req, res) => {
    const rawReg = String(req.body?.regNumber ?? req.body?.username ?? '').trim();
    const rawPass = String(req.body?.password ?? rawReg).trim();
    const requestedBatchId = req.body?.batchId ? Number(req.body.batchId) : null;

    if (!rawReg || !rawPass) {
      return res.status(400).json({
        error: 'Registration Number is required for both username and password.',
      });
    }

    const regNumber = normalizeRegNumber(rawReg);
    const password = normalizeRegNumber(rawPass);

    if (regNumber !== password) {
      return res.status(401).json({
        error: 'Invalid credentials. Your Registration Number is both your username and password.',
      });
    }

    const nowMs = Date.now();
    let batch;
    if (requestedBatchId && Number.isInteger(requestedBatchId)) {
      batch = db.prepare('SELECT * FROM exam_batches WHERE id = ?').get(requestedBatchId);
    } else {
      batch = resolveCurrentStudentBatch(db, nowMs);
    }

    if (!batch) {
      return res.status(403).json({
        error: 'No Active Examination Session is currently available. Please wait for the Examiner.',
      });
    }

    const effectiveStatus = computeEffectiveBatchStatus(batch, nowMs);
    if (effectiveStatus === 'ended') {
      return res.status(403).json({
        error: 'This examination batch has ended and is now closed.',
      });
    }

    // Strict registration prefix validation
    const prefixRegex = buildRegPrefixRegex(batch.reg_prefix);
    if (!prefixRegex.test(regNumber)) {
      return res.status(400).json({
        error: `Registration Number must start with "${String(batch.reg_prefix || '2609').toUpperCase()}" followed by 2–12 alphanumeric characters.`,
      });
    }

    // Lookup student in uploaded roster
    const rosterStudent = db
      .prepare('SELECT reg_number, roll_no, full_name, section FROM students WHERE reg_number = ?')
      .get(regNumber);

    // Enforce range constraint if configured
    if (!matchesBatchRange(regNumber, batch)) {
      return res.status(403).json({
        error:
          'Registration Number not found in the authorized roster for this batch. Contact the Examiner.',
      });
    }

    // Enforce Strict Roster Mode if toggled on for this batch
    if (batch.require_roster) {
      const sectionFilter = String(batch.section_filter || '').trim().toLowerCase();
      const sectionMismatch =
        sectionFilter &&
        String(rosterStudent?.section || '').trim().toLowerCase() !== sectionFilter;

      if (!rosterStudent || sectionMismatch) {
        return res.status(403).json({
          error:
            'Registration Number not found in the authorized roster for this batch. Contact the Examiner.',
        });
      }
    }

    const clientIp = getClientIp(req);
    const nowIso = new Date(nowMs).toISOString();

    // Atomic IP session binding inside SQLite IMMEDIATE transaction
    const bindTx = db.transaction(() => {
      const existing = db
        .prepare('SELECT * FROM student_sessions WHERE batch_id = ? AND reg_number = ?')
        .get(batch.id, regNumber);

      if (existing) {
        if (existing.bound_ip && existing.bound_ip !== clientIp) {
          return { blocked: true, existing };
        }
        db.prepare(
          `UPDATE student_sessions
           SET bound_ip = ?, last_seen_at = ?, is_online = 1
           WHERE id = ?`
        ).run(clientIp, nowIso, existing.id);
        return {
          blocked: false,
          isNew: false,
          session: db.prepare('SELECT * FROM student_sessions WHERE id = ?').get(existing.id),
        };
      }

      const info = db
        .prepare(
          `INSERT INTO student_sessions (
            batch_id, reg_number, bound_ip, assigned_question_id, login_at, last_seen_at, is_online
          ) VALUES (?, ?, ?, NULL, ?, ?, 1)`
        )
        .run(batch.id, regNumber, clientIp, nowIso, nowIso);

      return {
        blocked: false,
        isNew: true,
        session: db
          .prepare('SELECT * FROM student_sessions WHERE id = ?')
          .get(info.lastInsertRowid),
      };
    });

    const result = bindTx.immediate();
    if (result.blocked) {
      return res.status(403).json({
        error:
          'This Registration Number is already active on another lab terminal. Contact the Examiner to unlock.',
        code: 'IP_LOCKED',
      });
    }

    const token = jwt.sign(
      {
        role: 'student',
        sessionId: result.session.id,
        batchId: batch.id,
        regNumber,
      },
      config.JWT_SECRET,
      { expiresIn: '12h' }
    );

    res.cookie('student_token', token, cookieOptions(config, 12 * 60 * 60 * 1000));
    socketApi?.emitMonitorUpdate(batch.id, {
      type: result.isNew ? 'student_login' : 'student_relogin',
      regNumber,
    });

    const submissionsCount = db
      .prepare('SELECT COUNT(*) AS cnt FROM submissions WHERE batch_id = ? AND reg_number = ?')
      .get(batch.id, regNumber).cnt;

    return res.json({
      token,
      student: {
        session_id: result.session.id,
        reg_number: regNumber,
        full_name: rosterStudent?.full_name || '',
        roll_no: rosterStudent?.roll_no || '',
        section: rosterStudent?.section || '',
        bound_ip: result.session.bound_ip,
        login_at: result.session.login_at,
        assigned_question_id: result.session.assigned_question_id,
        submissions_count: submissionsCount,
      },
      batch: serializeBatchPublic(batch, nowMs),
      serverTime: nowIso,
      epochMs: nowMs,
    });
  });

  router.post('/student/logout', (req, res) => {
    const token = authMiddleware.extractToken(req, 'student_token');
    if (token) {
      try {
        const payload = jwt.verify(token, config.JWT_SECRET);
        if (payload.role === 'student' && payload.sessionId) {
          // Keep bound_ip locked so anti-impersonation holds even after logout
          db.prepare(
            'UPDATE student_sessions SET is_online = 0, last_seen_at = ? WHERE id = ?'
          ).run(new Date().toISOString(), payload.sessionId);
          socketApi?.emitMonitorUpdate(payload.batchId, {
            type: 'student_logout',
            regNumber: payload.regNumber,
          });
        }
      } catch {
        // Ignore invalid token on logout
      }
    }
    res.clearCookie('student_token', { path: '/' });
    return res.json({ ok: true });
  });

  router.get('/student/me', authMiddleware.requireStudent, (req, res) => {
    const nowMs = Date.now();
    const submissionsCount = db
      .prepare('SELECT COUNT(*) AS cnt FROM submissions WHERE batch_id = ? AND reg_number = ?')
      .get(req.batch.id, req.student.reg_number).cnt;

    return res.json({
      student: {
        session_id: req.session.id,
        reg_number: req.student.reg_number,
        full_name: req.student.full_name,
        roll_no: req.student.roll_no,
        section: req.student.section,
        bound_ip: req.session.bound_ip,
        login_at: req.session.login_at,
        assigned_question_id: req.session.assigned_question_id,
        submissions_count: submissionsCount,
      },
      batch: serializeBatchPublic(req.batch, nowMs),
      serverTime: new Date(nowMs).toISOString(),
      epochMs: nowMs,
    });
  });

  return router;
}

module.exports = { createAuthRouter };
