const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { getClientIp } = require('../utils/network');
const { logAuditEvent } = require('../db');
const { createRateLimiter } = require('../middleware/rateLimit');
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

  const adminFailLimiter = createRateLimiter({
    windowMs: config.ADMIN_LOGIN_WINDOW_MS,
    max: config.ADMIN_LOGIN_MAX_ATTEMPTS,
    keyFn: (req) => `${getClientIp(req)}::${String(req.body?.username || '').trim().toLowerCase()}`,
    message: 'Too many failed Examiner login attempts. Please wait before trying again.',
  });

  const adminIpLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    max: Math.max(15, config.ADMIN_LOGIN_MAX_ATTEMPTS * 3),
    keyFn: (req) => getClientIp(req),
    message: 'Too many Examiner login requests from this terminal. Please slow down.',
  });

  const studentIpLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    max: config.STUDENT_LOGIN_MAX_PER_MIN,
    keyFn: (req) => getClientIp(req),
    message: 'Too many sign-in attempts from this terminal. Please wait a moment and try again.',
  });

  function signAdminToken(admin) {
    return jwt.sign(
      { role: 'admin', adminId: admin.id, username: admin.username, tv: admin.token_version },
      config.ADMIN_JWT_SECRET,
      { algorithm: 'HS256', expiresIn: '16h', issuer: config.JWT_ISSUER, audience: 'admin' }
    );
  }

  function signStudentToken(session) {
    return jwt.sign(
      {
        role: 'student',
        sessionId: session.id,
        batchId: session.batch_id,
        regNumber: session.reg_number,
        tv: session.token_version,
      },
      config.STUDENT_JWT_SECRET,
      { algorithm: 'HS256', expiresIn: '12h', issuer: config.JWT_ISSUER, audience: 'student' }
    );
  }

  // ---- Admin / Examiner Auth (Async bcrypt + Rate Limiting + Token Version) ----
  router.post('/admin/login', adminIpLimiter.middleware, async (req, res) => {
    const username = String(req.body?.username || '').trim();
    const password = String(req.body?.password || '');
    const clientIp = getClientIp(req);

    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password are required.' });
    }
    if (username.length > 80 || password.length > 200) {
      return res.status(400).json({ error: 'Invalid credential length.' });
    }

    const failKey = `${clientIp}::${username.toLowerCase()}`;
    const failCheck = adminFailLimiter.checkAndRecord(failKey);
    if (!failCheck.allowed) {
      res.setHeader('Retry-After', String(failCheck.retryAfterSec));
      return res.status(429).json({
        error: 'Too many failed Examiner login attempts. Please wait before trying again.',
        retry_after_seconds: failCheck.retryAfterSec,
      });
    }

    const admin = db.prepare('SELECT * FROM admins WHERE username = ?').get(username);
    const valid = admin ? await bcrypt.compare(password, admin.password_hash) : false;

    if (!admin || !valid) {
      logAuditEvent(db, {
        admin: { id: admin?.id || null, username },
        action: 'ADMIN_LOGIN_FAILED',
        targetType: 'admin',
        targetId: username,
        details: 'Invalid username or password',
        ip: clientIp,
      });
      return res.status(401).json({ error: 'Invalid Examiner username or password.' });
    }

    const isDefaultPassword = password === 'Admin@2026' ? 1 : 0;
    if (Number(admin.using_default_password) !== isDefaultPassword) {
      db.prepare('UPDATE admins SET using_default_password = ? WHERE id = ?').run(
        isDefaultPassword,
        admin.id
      );
      admin.using_default_password = isDefaultPassword;
    }

    adminFailLimiter.resetKey(failKey);
    const token = signAdminToken(admin);
    logAuditEvent(db, {
      admin,
      action: 'ADMIN_LOGIN_SUCCESS',
      targetType: 'admin',
      targetId: admin.id,
      details: 'Signed in to Examiner Console',
      ip: clientIp,
    });

    res.cookie('admin_token', token, cookieOptions(config, 16 * 60 * 60 * 1000));
    return res.json({
      token,
      admin: {
        id: admin.id,
        username: admin.username,
        using_default_password: Boolean(admin.using_default_password),
        created_at: admin.created_at,
      },
    });
  });

  router.post('/admin/logout', (req, res) => {
    const token = authMiddleware.extractToken(req, 'admin_token');
    if (token) {
      try {
        const payload = jwt.verify(token, config.ADMIN_JWT_SECRET, {
          algorithms: ['HS256'],
          issuer: config.JWT_ISSUER,
          audience: 'admin',
        });
        if (payload.role === 'admin' && payload.adminId) {
          // Revoke all previously issued admin tokens immediately
          db.prepare('UPDATE admins SET token_version = token_version + 1 WHERE id = ?').run(
            payload.adminId
          );
          logAuditEvent(db, {
            admin: { id: payload.adminId, username: payload.username || '' },
            action: 'ADMIN_LOGOUT',
            targetType: 'admin',
            targetId: payload.adminId,
            ip: getClientIp(req),
          });
        }
      } catch {
        // Ignore invalid/expired token on logout
      }
    }
    res.clearCookie('admin_token', { path: '/' });
    return res.json({ ok: true });
  });

  router.post('/admin/change-password', authMiddleware.requireAdmin, async (req, res) => {
    const currentPassword = String(req.body?.current_password || '');
    const newPassword = String(req.body?.new_password || '');

    if (!currentPassword || !newPassword) {
      return res.status(400).json({ error: 'Current password and new password are required.' });
    }
    if (newPassword.length < 8 || newPassword.length > 200) {
      return res.status(400).json({ error: 'New password must be between 8 and 200 characters.' });
    }
    if (newPassword === 'Admin@2026') {
      return res.status(400).json({ error: 'Please choose a password different from the default.' });
    }

    const row = db.prepare('SELECT * FROM admins WHERE id = ?').get(req.admin.id);
    if (!row || !(await bcrypt.compare(currentPassword, row.password_hash))) {
      return res.status(401).json({ error: 'Current password is incorrect.' });
    }

    const newHash = await bcrypt.hash(newPassword, 10);
    db.prepare(
      'UPDATE admins SET password_hash = ?, token_version = token_version + 1, using_default_password = 0 WHERE id = ?'
    ).run(newHash, row.id);

    const updated = db.prepare('SELECT * FROM admins WHERE id = ?').get(row.id);
    const freshToken = signAdminToken(updated);
    res.cookie('admin_token', freshToken, cookieOptions(config, 16 * 60 * 60 * 1000));

    logAuditEvent(db, {
      admin: updated,
      action: 'ADMIN_PASSWORD_CHANGED',
      targetType: 'admin',
      targetId: updated.id,
      details: 'Password updated and prior tokens revoked',
      ip: getClientIp(req),
    });

    return res.json({
      ok: true,
      token: freshToken,
      admin: {
        id: updated.id,
        username: updated.username,
        using_default_password: false,
        created_at: updated.created_at,
      },
    });
  });

  router.get('/admin/me', authMiddleware.requireAdmin, (req, res) => {
    return res.json({ admin: req.admin });
  });

  // ---- Student Auth (Server-Resolved Batch + Optional PIN + Atomic IP Binding) ----
  router.post('/student/login', studentIpLimiter.middleware, async (req, res) => {
    const rawReg = String(req.body?.regNumber ?? req.body?.username ?? '').trim();
    const rawPass = String(req.body?.password ?? rawReg).trim();
    const rawPin = String(req.body?.accessPin ?? '').trim();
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
    const resolvedBatch = resolveCurrentStudentBatch(db, nowMs);
    let batch = resolvedBatch;

    if (requestedBatchId && Number.isInteger(requestedBatchId)) {
      if (config.ALLOW_MULTI_ACTIVE_BATCH_SELECT) {
        batch = db.prepare('SELECT * FROM exam_batches WHERE id = ?').get(requestedBatchId);
      } else if (!resolvedBatch || requestedBatchId !== resolvedBatch.id) {
        return res.status(403).json({
          error: 'Requested examination batch is not the currently active session.',
          code: 'BATCH_MISMATCH',
        });
      }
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

    // Optional per-batch Access PIN verification
    if (batch.access_pin_hash) {
      if (!rawPin || !(await bcrypt.compare(rawPin, batch.access_pin_hash))) {
        return res.status(401).json({
          error: 'Invalid or missing Examination Access PIN. Ask the Examiner for this batch PIN.',
          code: 'INVALID_PIN',
        });
      }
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

    // Atomic IP session binding + Open-Mode per-IP cap + Student snapshot persistence
    const bindTx = db.transaction(() => {
      const existing = db
        .prepare('SELECT * FROM student_sessions WHERE batch_id = ? AND reg_number = ?')
        .get(batch.id, regNumber);

      if (existing) {
        if (existing.bound_ip && existing.bound_ip !== clientIp) {
          return { blocked: 'IP_LOCKED', existing };
        }
        const snapName = rosterStudent?.full_name || existing.student_name_snapshot || '';
        const snapRoll = rosterStudent?.roll_no || existing.roll_no_snapshot || '';
        const snapSec = rosterStudent?.section || existing.section_snapshot || '';

        db.prepare(
          `UPDATE student_sessions
           SET bound_ip = ?, last_seen_at = ?, is_online = 1,
               student_name_snapshot = ?, roll_no_snapshot = ?, section_snapshot = ?
           WHERE id = ?`
        ).run(clientIp, nowIso, snapName, snapRoll, snapSec, existing.id);
        return {
          blocked: false,
          isNew: false,
          session: db.prepare('SELECT * FROM student_sessions WHERE id = ?').get(existing.id),
        };
      }

      // Guard against disk-exhaustion spam in Open Prefix Mode
      if (!batch.require_roster) {
        const ipSessions = db
          .prepare('SELECT COUNT(*) AS cnt FROM student_sessions WHERE batch_id = ? AND bound_ip = ?')
          .get(batch.id, clientIp).cnt;
        if (ipSessions >= config.MAX_OPEN_SESSIONS_PER_IP) {
          return { blocked: 'IP_SESSION_LIMIT' };
        }
      }

      const info = db
        .prepare(
          `INSERT INTO student_sessions (
            batch_id, reg_number, bound_ip, assigned_question_id,
            student_name_snapshot, roll_no_snapshot, section_snapshot,
            token_version, login_at, last_seen_at, is_online
          ) VALUES (?, ?, ?, NULL, ?, ?, ?, 1, ?, ?, 1)`
        )
        .run(
          batch.id,
          regNumber,
          clientIp,
          rosterStudent?.full_name || '',
          rosterStudent?.roll_no || '',
          rosterStudent?.section || '',
          nowIso,
          nowIso
        );

      return {
        blocked: false,
        isNew: true,
        session: db
          .prepare('SELECT * FROM student_sessions WHERE id = ?')
          .get(info.lastInsertRowid),
      };
    });

    const result = bindTx.immediate();
    if (result.blocked === 'IP_LOCKED') {
      return res.status(403).json({
        error:
          'This Registration Number is already active on another lab terminal. Contact the Examiner to unlock.',
        code: 'IP_LOCKED',
      });
    }
    if (result.blocked === 'IP_SESSION_LIMIT') {
      return res.status(429).json({
        error: `Maximum open-mode sessions (${config.MAX_OPEN_SESSIONS_PER_IP}) already registered from this terminal IP.`,
        code: 'IP_SESSION_LIMIT',
      });
    }

    const token = signStudentToken(result.session);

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
        full_name: result.session.student_name_snapshot || '',
        roll_no: result.session.roll_no_snapshot || '',
        section: result.session.section_snapshot || '',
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
        const payload = jwt.verify(token, config.STUDENT_JWT_SECRET, {
          algorithms: ['HS256'],
          issuer: config.JWT_ISSUER,
          audience: 'student',
        });
        if (payload.role === 'student' && payload.sessionId) {
          // Keep bound_ip locked for anti-impersonation, AND revoke the old JWT via token_version
          db.prepare(
            'UPDATE student_sessions SET is_online = 0, token_version = token_version + 1, last_seen_at = ? WHERE id = ?'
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
