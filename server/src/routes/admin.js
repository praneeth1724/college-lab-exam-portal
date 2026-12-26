const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');
const bcrypt = require('bcryptjs');
const archiver = require('archiver');
const { ensureDir } = require('../config');
const { logAuditEvent } = require('../db');
const { getClientIp, getLanAddresses } = require('../utils/network');
const {
  buildRegPrefixRegex,
  normalizeRegNumber,
  computeEffectiveBatchStatus,
  serializeBatchPublic,
  getEligibleRosterStudents,
} = require('../utils/batchLogic');
const { parseAndImportRoster } = require('../utils/rosterParser');
const {
  sanitizeExtension,
  sanitizeOriginalFilename,
  sanitizeFolderName,
  resolveSafePath,
  safeUnlink,
  verifyMediaMagicBytes,
  getPreviewKind,
  inferInlineMime,
  csvEscape,
  streamWithRange,
  readTextPreview,
} = require('../utils/files');

const PREVIEW_SANDBOX_CSP =
  "sandbox; default-src 'none'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'unsafe-inline'";

function createZipArchive(options = { zlib: { level: 1 } }) {
  if (typeof archiver === 'function') return archiver('zip', options);
  return new archiver.ZipArchive(options);
}

function parseMaxUploadMb(rawValue, fallback = 250) {
  if (rawValue === undefined || rawValue === null || rawValue === '') {
    return { value: fallback };
  }
  const num = Number(rawValue);
  if (!Number.isFinite(num) || num < 1 || num > 2048) {
    return { error: 'Max upload size must be a number between 1 and 2048 MB.' };
  }
  return { value: Math.floor(num) };
}

function buildBatchMonitorRows(db, batch) {
  const sessions = db
    .prepare(
      `SELECT ss.*,
              q.title AS question_title
       FROM student_sessions ss
       LEFT JOIN questions q ON q.id = ss.assigned_question_id
       WHERE ss.batch_id = ?
       ORDER BY ss.login_at ASC`
    )
    .all(batch.id);

  const submissions = db
    .prepare(
      `SELECT id, batch_id, reg_number, question_id, original_name, mime_type, size_bytes, submitted_at
       FROM submissions
       WHERE batch_id = ?
       ORDER BY submitted_at ASC, id ASC`
    )
    .all(batch.id);

  const subsByReg = new Map();
  for (const s of submissions) {
    if (!subsByReg.has(s.reg_number)) subsByReg.set(s.reg_number, []);
    subsByReg.get(s.reg_number).push(s);
  }

  const allStudents = db.prepare('SELECT * FROM students').all();
  const studentByReg = new Map();
  for (const st of allStudents) {
    studentByReg.set(st.reg_number, st);
  }

  const effectiveStatus = computeEffectiveBatchStatus(batch, Date.now());
  const sessionRegSet = new Set();
  const rows = [];

  for (const sess of sessions) {
    sessionRegSet.add(sess.reg_number);
    const st = studentByReg.get(sess.reg_number);
    const files = subsByReg.get(sess.reg_number) || [];
    const lastSubTime = files.length > 0 ? files[files.length - 1].submitted_at : null;

    let studentStatus;
    if (files.length > 0) {
      studentStatus = 'Submitted';
    } else if (effectiveStatus === 'waiting') {
      studentStatus = 'Waiting';
    } else if (sess.assigned_question_id) {
      studentStatus = 'In Progress';
    } else {
      studentStatus = 'Waiting';
    }

    rows.push({
      session_id: sess.id,
      reg_number: sess.reg_number,
      roll_no: st?.roll_no || sess.roll_no_snapshot || '',
      full_name: st?.full_name || sess.student_name_snapshot || '',
      section: st?.section || sess.section_snapshot || '',
      bound_ip: sess.bound_ip || '',
      assigned_question_id: sess.assigned_question_id,
      assigned_question_title: sess.question_title || '',
      login_at: sess.login_at,
      last_seen_at: sess.last_seen_at,
      is_online: Boolean(sess.is_online),
      status: studentStatus,
      submissions: files,
      file_count: files.length,
      total_size_bytes: files.reduce((acc, f) => acc + (f.size_bytes || 0), 0),
      last_submitted_at: lastSubTime,
    });
  }

  const eligibleRoster = getEligibleRosterStudents(db, batch);
  let absentCount = 0;

  if (batch.require_roster) {
    for (const st of eligibleRoster) {
      if (!sessionRegSet.has(st.reg_number)) {
        absentCount += 1;
        rows.push({
          session_id: null,
          reg_number: st.reg_number,
          roll_no: st.roll_no || '',
          full_name: st.full_name || '',
          section: st.section || '',
          bound_ip: '',
          assigned_question_id: null,
          assigned_question_title: '',
          login_at: null,
          last_seen_at: null,
          is_online: false,
          status: 'Absent',
          submissions: [],
          file_count: 0,
          total_size_bytes: 0,
          last_submitted_at: null,
        });
      }
    }
  }

  // Sort by Roll No (natural) then Reg Number
  rows.sort((a, b) => {
    const rollA = a.roll_no || '\uffff';
    const rollB = b.roll_no || '\uffff';
    const rc = rollA.localeCompare(rollB, 'en', { numeric: true, sensitivity: 'base' });
    if (rc !== 0) return rc;
    return a.reg_number.localeCompare(b.reg_number, 'en', { numeric: true, sensitivity: 'base' });
  });

  const loggedInCount = sessions.length;
  const onlineNowCount = sessions.filter((s) => s.is_online === 1).length;
  const submittedCount = rows.filter((r) => r.status === 'Submitted').length;
  const totalExpected = batch.require_roster ? eligibleRoster.length : loggedInCount;
  const pendingOrAbsentCount = batch.require_roster
    ? totalExpected - submittedCount
    : loggedInCount - submittedCount;

  const totalQuestions = db
    .prepare(
      String(batch.question_tag || 'ALL').toUpperCase() === 'ALL'
        ? 'SELECT COUNT(*) AS cnt FROM questions WHERE is_active = 1'
        : 'SELECT COUNT(*) AS cnt FROM questions WHERE is_active = 1 AND UPPER(TRIM(category_tag)) = UPPER(TRIM(?))'
    )
    .get(
      ...(String(batch.question_tag || 'ALL').toUpperCase() === 'ALL' ? [] : [batch.question_tag])
    ).cnt;

  return {
    rows,
    kpis: {
      total_roster_expected: totalExpected,
      logged_in: loggedInCount,
      online_now: onlineNowCount,
      submitted: submittedCount,
      pending_absent: Math.max(0, pendingOrAbsentCount),
      absent: absentCount,
      total_questions: totalQuestions,
    },
  };
}

function buildBatchCsv(rows, includeBatchColumn = false, batchName = '') {
  const headers = includeBatchColumn
    ? [
        'Batch_Name',
        'Roll_No',
        'Reg_Number',
        'Student_Name',
        'Section',
        'PC_IP',
        'Assigned_Question_ID',
        'Assigned_Question_Title',
        'Login_Time',
        'Status',
        'Submitted_Files',
        'Submission_Time',
      ]
    : [
        'Roll_No',
        'Reg_Number',
        'Student_Name',
        'Section',
        'PC_IP',
        'Assigned_Question_ID',
        'Assigned_Question_Title',
        'Login_Time',
        'Status',
        'Submitted_Files',
        'Submission_Time',
      ];

  const lines = [headers.join(',')];
  for (const r of rows) {
    const fileList = r.submissions.map((f) => f.original_name).join('; ');
    const cols = [
      r.roll_no,
      r.reg_number,
      r.full_name,
      r.section,
      r.bound_ip,
      r.assigned_question_id || '',
      r.assigned_question_title,
      r.login_at || '',
      r.status,
      fileList,
      r.last_submitted_at || '',
    ];
    if (includeBatchColumn) {
      cols.unshift(batchName);
    }
    lines.push(cols.map(csvEscape).join(','));
  }
  return lines.join('\r\n') + '\r\n';
}

function makeStudentFolderName(row) {
  const safeReg = sanitizeFolderName(row.reg_number, 'student');
  if (row.roll_no && String(row.roll_no).trim()) {
    const safeRoll = sanitizeFolderName(row.roll_no, '');
    if (safeRoll) return `${safeReg}_${safeRoll}`;
  }
  return safeReg;
}

function deduplicateFilename(usedSet, filename) {
  const clean = sanitizeOriginalFilename(filename);
  if (!usedSet.has(clean.toLowerCase())) {
    usedSet.add(clean.toLowerCase());
    return clean;
  }
  const ext = path.extname(clean);
  const base = path.basename(clean, ext);
  let i = 2;
  while (usedSet.has(`${base}_${i}${ext}`.toLowerCase())) {
    i += 1;
  }
  const candidate = `${base}_${i}${ext}`;
  usedSet.add(candidate.toLowerCase());
  return candidate;
}

function createAdminRouter(db, config, authMiddleware, socketApi) {
  const router = express.Router();

  // All /api/admin/* endpoints below require examiner auth
  router.use('/admin', authMiddleware.requireAdmin);

  // =========================================================================
  // 1. Institution Settings
  // =========================================================================
  router.get('/admin/settings', (req, res) => {
    const settings = db.prepare('SELECT * FROM institution_settings WHERE id = 1').get();
    res.json({
      settings,
      lanAddresses: getLanAddresses(),
      port: config.PORT,
    });
  });

  router.put('/admin/settings', (req, res) => {
    const collegeName = String(req.body?.college_name || '').trim();
    const departmentName = String(req.body?.department_name || '').trim();
    const defaultRegPrefix = String(req.body?.default_reg_prefix || '2609')
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
    const parsedMax = parseMaxUploadMb(req.body?.default_max_upload_mb, 250);

    if (!collegeName || !departmentName) {
      return res.status(400).json({ error: 'College Name and Department Name are required.' });
    }
    if (collegeName.length > 200 || departmentName.length > 200) {
      return res.status(400).json({ error: 'College Name and Department Name must be under 200 characters.' });
    }
    if (!defaultRegPrefix || defaultRegPrefix.length < 2 || defaultRegPrefix.length > 10) {
      return res.status(400).json({ error: 'Default Registration Prefix must be 2–10 alphanumeric characters.' });
    }
    if (parsedMax.error) {
      return res.status(400).json({ error: parsedMax.error });
    }

    const now = new Date().toISOString();
    db.prepare(
      `UPDATE institution_settings
       SET college_name = ?, department_name = ?, default_reg_prefix = ?, default_max_upload_mb = ?, updated_at = ?
       WHERE id = 1`
    ).run(collegeName, departmentName, defaultRegPrefix, parsedMax.value, now);

    logAuditEvent(db, {
      admin: req.admin,
      action: 'SETTINGS_UPDATED',
      targetType: 'settings',
      targetId: '1',
      details: `Prefix=${defaultRegPrefix}, MaxUpload=${parsedMax.value}MB`,
      ip: getClientIp(req),
    });

    const updated = db.prepare('SELECT * FROM institution_settings WHERE id = 1').get();
    return res.json({ settings: updated });
  });

  // =========================================================================
  // 2. Student Roster Management
  // =========================================================================
  router.get('/admin/students/template', (req, res) => {
    const settings = db.prepare('SELECT default_reg_prefix FROM institution_settings WHERE id = 1').get();
    const p = settings?.default_reg_prefix || '2609';
    const csv = [
      'reg_number,roll_no,full_name,section',
      `${p}001,R01,Aarav Sharma,A`,
      `${p}002,R02,Diya Patel,A`,
      `${p}003,R03,Rohan Nair,B`,
    ].join('\r\n') + '\r\n';

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="student_roster_template.csv"');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.send(csv);
  });

  const rosterUpload = multer({
    storage: multer.diskStorage({
      destination: (req, file, cb) => {
        ensureDir(config.TMP_IMPORTS_DIR);
        cb(null, config.TMP_IMPORTS_DIR);
      },
      filename: (req, file, cb) => {
        const ext = sanitizeExtension(file.originalname) || '.tmp';
        cb(null, `roster_${crypto.randomUUID()}${ext}`);
      },
    }),
    limits: { fileSize: config.MAX_ROSTER_UPLOAD_MB * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
      const ext = sanitizeExtension(file.originalname);
      if (!['.csv', '.xlsx'].includes(ext)) {
        return cb(
          new Error('Only .xlsx and .csv roster files are supported. Save legacy .xls files as .xlsx or .csv first.')
        );
      }
      cb(null, true);
    },
  });

  router.post('/admin/students/import', (req, res) => {
    rosterUpload.single('file')(req, res, async (err) => {
      if (err) {
        if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
          return res.status(413).json({ error: `Roster file exceeds ${config.MAX_ROSTER_UPLOAD_MB} MB limit.` });
        }
        return res.status(400).json({ error: err.message || 'Roster upload failed.' });
      }
      if (!req.file) {
        return res.status(400).json({ error: 'Please select a .xlsx or .csv file to upload.' });
      }

      try {
        const settings = db
          .prepare('SELECT default_reg_prefix FROM institution_settings WHERE id = 1')
          .get();
        const regPrefix = String(req.body?.reg_prefix || settings?.default_reg_prefix || '2609')
          .trim()
          .toUpperCase()
          .replace(/[^A-Z0-9]/g, '');

        if (!regPrefix || regPrefix.length < 2) {
          return res.status(400).json({ error: 'Invalid registration prefix.' });
        }

        const ext = sanitizeExtension(req.file.originalname);
        const report = await parseAndImportRoster(db, req.file.path, regPrefix, ext);

        logAuditEvent(db, {
          admin: req.admin,
          action: 'ROSTER_IMPORTED',
          targetType: 'students',
          details: `Added=${report.added}, Updated=${report.updated}, Skipped=${report.skipped.length}`,
          ip: getClientIp(req),
        });

        return res.json({
          ...report,
          reg_prefix: regPrefix,
        });
      } catch (parseErr) {
        return res.status(400).json({ error: parseErr.message || 'Failed to parse roster file.' });
      } finally {
        safeUnlink(req.file.path);
      }
    });
  });

  router.get('/admin/students', (req, res) => {
    const search = String(req.query.search || '').trim();
    const section = String(req.query.section || '').trim();
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(200, Math.max(10, Number(req.query.limit) || 25));
    const offset = (page - 1) * limit;

    const conditions = [];
    const params = [];

    if (search) {
      conditions.push('(reg_number LIKE ? OR full_name LIKE ? OR roll_no LIKE ?)');
      const pattern = `%${search}%`;
      params.push(pattern, pattern, pattern);
    }
    if (section) {
      conditions.push('UPPER(TRIM(section)) = UPPER(TRIM(?))');
      params.push(section);
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const total = db.prepare(`SELECT COUNT(*) AS cnt FROM students ${where}`).get(...params).cnt;
    const students = db
      .prepare(
        `SELECT * FROM students ${where}
         ORDER BY section ASC, roll_no ASC, reg_number ASC
         LIMIT ? OFFSET ?`
      )
      .all(...params, limit, offset);

    const sections = db
      .prepare("SELECT DISTINCT section FROM students WHERE section != '' ORDER BY section ASC")
      .all()
      .map((r) => r.section);

    return res.json({
      students,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      sections,
    });
  });

  router.post('/admin/students', (req, res) => {
    const settings = db
      .prepare('SELECT default_reg_prefix FROM institution_settings WHERE id = 1')
      .get();
    const regPrefix = settings?.default_reg_prefix || '2609';
    const regNumber = normalizeRegNumber(req.body?.reg_number);
    const fullName = String(req.body?.full_name || '').trim();
    const rollNo = String(req.body?.roll_no || '').trim();
    const section = String(req.body?.section || '').trim();

    if (!regNumber || !buildRegPrefixRegex(regPrefix).test(regNumber)) {
      return res.status(400).json({
        error: `Registration Number must start with "${regPrefix}" followed by 2–12 alphanumeric characters.`,
      });
    }
    if (!fullName) {
      return res.status(400).json({ error: 'Student Name is required.' });
    }
    if (fullName.length > 150 || rollNo.length > 40 || section.length > 40) {
      return res.status(400).json({ error: 'Student field exceeds maximum length.' });
    }

    const now = new Date().toISOString();
    const existing = db.prepare('SELECT id FROM students WHERE reg_number = ?').get(regNumber);
    if (existing) {
      return res.status(409).json({
        error: `Student with Registration Number ${regNumber} already exists.`,
      });
    }

    const info = db
      .prepare(
        `INSERT INTO students (reg_number, roll_no, full_name, section, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(regNumber, rollNo, fullName, section, now, now);

    const student = db.prepare('SELECT * FROM students WHERE id = ?').get(info.lastInsertRowid);
    return res.status(201).json({ student });
  });

  router.put('/admin/students/:id', (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM students WHERE id = ?').get(id);
    if (!existing) {
      return res.status(404).json({ error: 'Student not found.' });
    }

    const settings = db
      .prepare('SELECT default_reg_prefix FROM institution_settings WHERE id = 1')
      .get();
    const regPrefix = settings?.default_reg_prefix || '2609';

    const regNumber = req.body?.reg_number !== undefined
      ? normalizeRegNumber(req.body.reg_number)
      : existing.reg_number;
    const fullName =
      req.body?.full_name !== undefined ? String(req.body.full_name).trim() : existing.full_name;
    const rollNo =
      req.body?.roll_no !== undefined ? String(req.body.roll_no).trim() : existing.roll_no;
    const section =
      req.body?.section !== undefined ? String(req.body.section).trim() : existing.section;

    if (!regNumber || !buildRegPrefixRegex(regPrefix).test(regNumber)) {
      return res.status(400).json({
        error: `Registration Number must start with "${regPrefix}" followed by 2–12 alphanumeric characters.`,
      });
    }
    if (!fullName) {
      return res.status(400).json({ error: 'Student Name is required.' });
    }
    if (fullName.length > 150 || rollNo.length > 40 || section.length > 40) {
      return res.status(400).json({ error: 'Student field exceeds maximum length.' });
    }

    const conflict = db
      .prepare('SELECT id FROM students WHERE reg_number = ? AND id != ?')
      .get(regNumber, id);
    if (conflict) {
      return res.status(409).json({ error: `Registration Number ${regNumber} already exists.` });
    }

    const now = new Date().toISOString();
    db.prepare(
      `UPDATE students
       SET reg_number = ?, roll_no = ?, full_name = ?, section = ?, updated_at = ?
       WHERE id = ?`
    ).run(regNumber, rollNo, fullName, section, now, id);

    const updated = db.prepare('SELECT * FROM students WHERE id = ?').get(id);
    return res.json({ student: updated });
  });

  router.delete('/admin/students/:id', (req, res) => {
    const id = Number(req.params.id);
    const info = db.prepare('DELETE FROM students WHERE id = ?').run(id);
    if (info.changes === 0) {
      return res.status(404).json({ error: 'Student not found.' });
    }
    return res.json({ ok: true });
  });

  router.delete('/admin/students', (req, res) => {
    if (!req.body?.confirm) {
      return res.status(400).json({ error: 'Confirmation flag is required to clear the roster.' });
    }
    const info = db.prepare('DELETE FROM students').run();
    logAuditEvent(db, {
      admin: req.admin,
      action: 'ROSTER_CLEARED',
      targetType: 'students',
      details: `Deleted ${info.changes} roster entries (historical session snapshots preserved)`,
      ip: getClientIp(req),
    });
    return res.json({ ok: true, deleted: info.changes });
  });

  // =========================================================================
  // 3. Batch Scheduler & Control
  // =========================================================================
  function enrichBatch(batch, nowMs = Date.now()) {
    const pub = serializeBatchPublic(batch, nowMs);
    const loggedIn = db
      .prepare('SELECT COUNT(*) AS cnt FROM student_sessions WHERE batch_id = ?')
      .get(batch.id).cnt;
    const online = db
      .prepare('SELECT COUNT(*) AS cnt FROM student_sessions WHERE batch_id = ? AND is_online = 1')
      .get(batch.id).cnt;
    const submitted = db
      .prepare('SELECT COUNT(DISTINCT reg_number) AS cnt FROM submissions WHERE batch_id = ?')
      .get(batch.id).cnt;
    const fileCount = db
      .prepare('SELECT COUNT(*) AS cnt FROM submissions WHERE batch_id = ?')
      .get(batch.id).cnt;
    return {
      ...pub,
      stats: {
        logged_in: loggedIn,
        online_now: online,
        submitted,
        file_count: fileCount,
      },
    };
  }

  async function validateBatchPayload(body, existing = null) {
    const settings = db.prepare('SELECT * FROM institution_settings WHERE id = 1').get();
    const exam_date = String(body?.exam_date ?? existing?.exam_date ?? '').trim();
    const batch_name = String(body?.batch_name ?? existing?.batch_name ?? '').trim();
    const exam_title = String(body?.exam_title ?? existing?.exam_title ?? '').trim();
    const subject_code = String(body?.subject_code ?? existing?.subject_code ?? '').trim();
    const reg_prefix = String(
      body?.reg_prefix ?? existing?.reg_prefix ?? settings?.default_reg_prefix ?? '2609'
    )
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
    const require_roster =
      body?.require_roster !== undefined
        ? body.require_roster
          ? 1
          : 0
        : existing?.require_roster ?? 1;
    const section_filter = String(body?.section_filter ?? existing?.section_filter ?? '').trim();
    const reg_range_start = normalizeRegNumber(
      body?.reg_range_start ?? existing?.reg_range_start ?? ''
    );
    const reg_range_end = normalizeRegNumber(
      body?.reg_range_end ?? existing?.reg_range_end ?? ''
    );
    const question_tag = String(body?.question_tag ?? existing?.question_tag ?? 'ALL').trim() || 'ALL';
    const start_time_raw = body?.start_time ?? existing?.start_time;
    const end_time_raw = body?.end_time ?? existing?.end_time;
    const parsedMax = parseMaxUploadMb(
      body?.max_upload_mb,
      existing?.max_upload_mb ?? settings?.default_max_upload_mb ?? 250
    );
    const allow_resubmit =
      body?.allow_resubmit !== undefined
        ? body.allow_resubmit
          ? 1
          : 0
        : existing?.allow_resubmit ?? 1;
    const status = String(body?.status ?? existing?.status ?? 'scheduled').trim().toLowerCase();

    if (!/^\d{4}-\d{2}-\d{2}$/.test(exam_date)) {
      return { error: 'Exam Date must be formatted as YYYY-MM-DD.' };
    }
    if (!batch_name || !exam_title) {
      return { error: 'Batch Name and Exam Title are required.' };
    }
    if (batch_name.length > 200 || exam_title.length > 200 || subject_code.length > 40 || section_filter.length > 40 || question_tag.length > 60) {
      return { error: 'One or more batch fields exceed the maximum allowed length.' };
    }
    if (!reg_prefix || reg_prefix.length < 2 || reg_prefix.length > 10) {
      return { error: 'Registration Prefix must be 2–10 alphanumeric characters.' };
    }
    if (parsedMax.error) {
      return { error: parsedMax.error };
    }
    const startMs = Date.parse(start_time_raw);
    const endMs = Date.parse(end_time_raw);
    if (isNaN(startMs) || isNaN(endMs)) {
      return { error: 'Valid start time and end time are required.' };
    }
    if (endMs <= startMs) {
      return { error: 'End time must be after start time.' };
    }
    if (!['scheduled', 'active', 'paused', 'ended'].includes(status)) {
      return { error: 'Invalid batch status.' };
    }

    // Optional per-batch Access PIN (omitting keeps existing; empty string clears; non-empty hashes)
    let access_pin_hash = existing?.access_pin_hash || '';
    if (body?.clear_pin === true) {
      access_pin_hash = '';
    } else if (body?.access_pin !== undefined) {
      const pinStr = String(body.access_pin).trim();
      if (pinStr === '') {
        if (!existing) access_pin_hash = '';
      } else if (pinStr.length < 4 || pinStr.length > 16) {
        return { error: 'Optional Access PIN must be between 4 and 16 characters.' };
      } else {
        access_pin_hash = await bcrypt.hash(pinStr, 10);
      }
    }

    return {
      data: {
        exam_date,
        batch_name,
        exam_title,
        subject_code,
        reg_prefix,
        require_roster,
        section_filter,
        reg_range_start,
        reg_range_end,
        question_tag,
        start_time: new Date(startMs).toISOString(),
        end_time: new Date(endMs).toISOString(),
        max_upload_mb: parsedMax.value,
        allow_resubmit,
        access_pin_hash,
        status,
      },
    };
  }

  router.get('/admin/batches', (req, res) => {
    const nowMs = Date.now();
    const batches = db
      .prepare('SELECT * FROM exam_batches ORDER BY exam_date DESC, start_time ASC, id ASC')
      .all()
      .map((b) => enrichBatch(b, nowMs));

    return res.json({ batches, serverTime: new Date(nowMs).toISOString(), epochMs: nowMs });
  });

  router.post('/admin/batches', async (req, res) => {
    const { data, error } = await validateBatchPayload(req.body);
    if (error) return res.status(400).json({ error });

    const now = new Date().toISOString();
    const info = db
      .prepare(
        `INSERT INTO exam_batches (
          exam_date, batch_name, exam_title, subject_code, reg_prefix,
          require_roster, section_filter, reg_range_start, reg_range_end,
          question_tag, start_time, end_time, max_upload_mb, allow_resubmit,
          access_pin_hash, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        data.exam_date,
        data.batch_name,
        data.exam_title,
        data.subject_code,
        data.reg_prefix,
        data.require_roster,
        data.section_filter,
        data.reg_range_start,
        data.reg_range_end,
        data.question_tag,
        data.start_time,
        data.end_time,
        data.max_upload_mb,
        data.allow_resubmit,
        data.access_pin_hash,
        data.status,
        now
      );

    const created = db.prepare('SELECT * FROM exam_batches WHERE id = ?').get(info.lastInsertRowid);
    logAuditEvent(db, {
      admin: req.admin,
      action: 'BATCH_CREATED',
      targetType: 'batch',
      targetId: created.id,
      details: `${created.exam_date} ${created.batch_name} (roster=${created.require_roster}, pin=${Boolean(created.access_pin_hash)})`,
      ip: getClientIp(req),
    });
    const enriched = enrichBatch(created);
    socketApi?.emitBatchUpdated(serializeBatchPublic(created));
    return res.status(201).json({ batch: enriched });
  });

  router.put('/admin/batches/:id', async (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM exam_batches WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: 'Batch not found.' });

    const { data, error } = await validateBatchPayload(req.body, existing);
    if (error) return res.status(400).json({ error });

    db.prepare(
      `UPDATE exam_batches
       SET exam_date = ?, batch_name = ?, exam_title = ?, subject_code = ?, reg_prefix = ?,
           require_roster = ?, section_filter = ?, reg_range_start = ?, reg_range_end = ?,
           question_tag = ?, start_time = ?, end_time = ?, max_upload_mb = ?,
           allow_resubmit = ?, access_pin_hash = ?, status = ?
       WHERE id = ?`
    ).run(
      data.exam_date,
      data.batch_name,
      data.exam_title,
      data.subject_code,
      data.reg_prefix,
      data.require_roster,
      data.section_filter,
      data.reg_range_start,
      data.reg_range_end,
      data.question_tag,
      data.start_time,
      data.end_time,
      data.max_upload_mb,
      data.allow_resubmit,
      data.access_pin_hash,
      data.status,
      id
    );

    const updated = db.prepare('SELECT * FROM exam_batches WHERE id = ?').get(id);
    socketApi?.emitBatchUpdated(serializeBatchPublic(updated));
    return res.json({ batch: enrichBatch(updated) });
  });

  router.post('/admin/batches/:id/clone', (req, res) => {
    const id = Number(req.params.id);
    const src = db.prepare('SELECT * FROM exam_batches WHERE id = ?').get(id);
    if (!src) return res.status(404).json({ error: 'Batch not found.' });

    const durationMs = Math.max(15 * 60 * 1000, Date.parse(src.end_time) - Date.parse(src.start_time));
    const newStartMs = req.body?.start_time !== undefined
      ? Date.parse(req.body.start_time)
      : Date.parse(src.end_time) + 30 * 60 * 1000;
    const newEndMs = req.body?.end_time !== undefined
      ? Date.parse(req.body.end_time)
      : newStartMs + durationMs;
    const newDate = String(req.body?.exam_date || src.exam_date).trim();
    const newName = String(req.body?.batch_name || `${src.batch_name} (Copy)`).trim().slice(0, 200);

    if (!/^\d{4}-\d{2}-\d{2}$/.test(newDate)) {
      return res.status(400).json({ error: 'Exam Date must be formatted as YYYY-MM-DD.' });
    }
    if (isNaN(newStartMs) || isNaN(newEndMs)) {
      return res.status(400).json({ error: 'Invalid start_time or end_time value for cloned batch.' });
    }
    if (newEndMs <= newStartMs) {
      return res.status(400).json({ error: 'Cloned batch end_time must be after start_time.' });
    }

    const now = new Date().toISOString();
    const info = db
      .prepare(
        `INSERT INTO exam_batches (
          exam_date, batch_name, exam_title, subject_code, reg_prefix,
          require_roster, section_filter, reg_range_start, reg_range_end,
          question_tag, start_time, end_time, max_upload_mb, allow_resubmit,
          access_pin_hash, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', ?)`
      )
      .run(
        newDate,
        newName,
        src.exam_title,
        src.subject_code,
        src.reg_prefix,
        src.require_roster,
        src.section_filter,
        src.reg_range_start,
        src.reg_range_end,
        src.question_tag,
        new Date(newStartMs).toISOString(),
        new Date(newEndMs).toISOString(),
        src.max_upload_mb,
        src.allow_resubmit,
        src.access_pin_hash || '',
        now
      );

    const cloned = db.prepare('SELECT * FROM exam_batches WHERE id = ?').get(info.lastInsertRowid);
    return res.status(201).json({ batch: enrichBatch(cloned) });
  });

  router.post('/admin/batches/:id/status', (req, res) => {
    const id = Number(req.params.id);
    const status = String(req.body?.status || '').trim().toLowerCase();
    if (!['scheduled', 'active', 'paused', 'ended'].includes(status)) {
      return res.status(400).json({ error: 'Status must be scheduled, active, paused, or ended.' });
    }
    const batch = db.prepare('SELECT * FROM exam_batches WHERE id = ?').get(id);
    if (!batch) return res.status(404).json({ error: 'Batch not found.' });

    db.prepare('UPDATE exam_batches SET status = ? WHERE id = ?').run(status, id);
    const updated = db.prepare('SELECT * FROM exam_batches WHERE id = ?').get(id);
    logAuditEvent(db, {
      admin: req.admin,
      action: 'BATCH_STATUS_CHANGED',
      targetType: 'batch',
      targetId: id,
      details: `${batch.batch_name}: ${batch.status} -> ${status}`,
      ip: getClientIp(req),
    });
    socketApi?.emitBatchUpdated(serializeBatchPublic(updated));
    return res.json({ batch: enrichBatch(updated) });
  });

  router.post('/admin/batches/:id/extend', (req, res) => {
    const id = Number(req.params.id);
    const minutes = Math.min(180, Math.max(1, Number(req.body?.minutes) || 10));
    const batch = db.prepare('SELECT * FROM exam_batches WHERE id = ?').get(id);
    if (!batch) return res.status(404).json({ error: 'Batch not found.' });

    // Require explicit reopen confirmation when extending a manually ended batch
    if (batch.status === 'ended' && req.body?.reopen !== true) {
      return res.status(409).json({
        error: 'This batch has already ended. Confirm reopen to extend its deadline.',
        code: 'BATCH_ENDED_REOPEN_REQUIRED',
      });
    }

    const nowMs = Date.now();
    const baseEndMs = Math.max(Date.parse(batch.end_time), nowMs);
    const newEndIso = new Date(baseEndMs + minutes * 60 * 1000).toISOString();
    const newStatus = batch.status === 'ended' || batch.status === 'paused' ? 'active' : batch.status;

    db.prepare('UPDATE exam_batches SET end_time = ?, status = ? WHERE id = ?').run(
      newEndIso,
      newStatus,
      id
    );
    const updated = db.prepare('SELECT * FROM exam_batches WHERE id = ?').get(id);
    logAuditEvent(db, {
      admin: req.admin,
      action: batch.status === 'ended' ? 'BATCH_REOPENED_EXTENDED' : 'BATCH_EXTENDED',
      targetType: 'batch',
      targetId: id,
      details: `${batch.batch_name} extended by +${minutes}m`,
      ip: getClientIp(req),
    });
    socketApi?.emitBatchUpdated(serializeBatchPublic(updated));
    return res.json({ batch: enrichBatch(updated) });
  });

  router.delete('/admin/batches/:id', (req, res) => {
    const id = Number(req.params.id);
    const batch = db.prepare('SELECT * FROM exam_batches WHERE id = ?').get(id);
    if (!batch) return res.status(404).json({ error: 'Batch not found.' });

    const subCount = db
      .prepare('SELECT COUNT(*) AS cnt FROM submissions WHERE batch_id = ?')
      .get(id).cnt;
    if (subCount > 0 && req.query.force !== 'true') {
      return res.status(409).json({
        error: `This batch has ${subCount} student submission(s). Download the archive before deleting, or confirm force delete.`,
      });
    }

    const subs = db
      .prepare('SELECT stored_name FROM submissions WHERE batch_id = ?')
      .all(id);
    db.prepare('DELETE FROM exam_batches WHERE id = ?').run(id);
    for (const s of subs) {
      try {
        safeUnlink(resolveSafePath(config.SUBMISSIONS_DIR, s.stored_name));
      } catch {
        // ignore
      }
    }
    logAuditEvent(db, {
      admin: req.admin,
      action: 'BATCH_DELETED',
      targetType: 'batch',
      targetId: id,
      details: `Deleted ${batch.batch_name} (${batch.exam_date}, ${subCount} submissions)`,
      ip: getClientIp(req),
    });
    return res.json({ ok: true });
  });

  // =========================================================================
  // 4. Live Student Monitor & Session Unlock
  // =========================================================================
  router.get('/admin/batches/:batchId/monitor', (req, res) => {
    const batchId = Number(req.params.batchId);
    const batch = db.prepare('SELECT * FROM exam_batches WHERE id = ?').get(batchId);
    if (!batch) return res.status(404).json({ error: 'Batch not found.' });

    const nowMs = Date.now();
    const { rows, kpis } = buildBatchMonitorRows(db, batch);

    return res.json({
      batch: serializeBatchPublic(batch, nowMs),
      kpis,
      rows,
      serverTime: new Date(nowMs).toISOString(),
      epochMs: nowMs,
    });
  });

  router.post('/admin/sessions/:sessionId/unlock', (req, res) => {
    const sessionId = Number(req.params.sessionId);
    const session = db.prepare('SELECT * FROM student_sessions WHERE id = ?').get(sessionId);
    if (!session) return res.status(404).json({ error: 'Student session not found.' });

    // Clear bound_ip AND increment token_version to revoke old terminal JWT immediately
    db.prepare(
      'UPDATE student_sessions SET bound_ip = NULL, is_online = 0, token_version = token_version + 1, last_seen_at = ? WHERE id = ?'
    ).run(new Date().toISOString(), sessionId);

    logAuditEvent(db, {
      admin: req.admin,
      action: 'SESSION_UNLOCKED',
      targetType: 'session',
      targetId: sessionId,
      details: `Unlocked ${session.reg_number} (was ${session.bound_ip || 'none'}) in batch ${session.batch_id}`,
      ip: getClientIp(req),
    });

    socketApi?.emitSessionUnlocked(session.id, session.batch_id, session.reg_number);
    return res.json({
      ok: true,
      message: `Terminal binding unlocked for ${session.reg_number}. Student may sign in from a new PC.`,
    });
  });

  // =========================================================================
  // 5. Question Bank & Media Management
  // =========================================================================
  function getQuestionWithDetails(questionRow) {
    const media = db
      .prepare(
        `SELECT id, question_id, media_type, original_name, mime_type, size_bytes
         FROM question_media WHERE question_id = ? ORDER BY id ASC`
      )
      .all(questionRow.id)
      .map((m) => ({ ...m, url: `/api/media/${m.id}` }));

    const assignedCount = db
      .prepare('SELECT COUNT(*) AS cnt FROM student_sessions WHERE assigned_question_id = ?')
      .get(questionRow.id).cnt;

    return {
      ...questionRow,
      is_active: Boolean(questionRow.is_active),
      media,
      assigned_count: assignedCount,
    };
  }

  router.get('/admin/questions', (req, res) => {
    const tag = String(req.query.tag || '').trim();
    const active = req.query.active;
    const conditions = [];
    const params = [];

    if (tag && tag.toUpperCase() !== 'ALL_FILTER') {
      conditions.push('UPPER(TRIM(category_tag)) = UPPER(TRIM(?))');
      params.push(tag);
    }
    if (active === 'true' || active === '1') {
      conditions.push('is_active = 1');
    } else if (active === 'false' || active === '0') {
      conditions.push('is_active = 0');
    }

    const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = db
      .prepare(`SELECT * FROM questions ${where} ORDER BY id DESC`)
      .all(...params)
      .map(getQuestionWithDetails);

    const tags = db
      .prepare('SELECT DISTINCT category_tag FROM questions ORDER BY category_tag ASC')
      .all()
      .map((r) => r.category_tag);

    return res.json({ questions: rows, tags });
  });

  router.post('/admin/questions', (req, res) => {
    const title = String(req.body?.title || '').trim();
    const bodyText = String(req.body?.body_text || '').trim();
    const categoryTag = String(req.body?.category_tag || 'ALL').trim() || 'ALL';
    const isActive = req.body?.is_active === undefined ? 1 : req.body.is_active ? 1 : 0;

    if (!title || !bodyText) {
      return res.status(400).json({ error: 'Question Title and Statement are required.' });
    }
    if (title.length > 250 || bodyText.length > 100_000 || categoryTag.length > 60) {
      return res.status(400).json({ error: 'Question field exceeds maximum allowed length.' });
    }

    const info = db
      .prepare(
        `INSERT INTO questions (title, body_text, category_tag, is_active, created_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(title, bodyText, categoryTag, isActive, new Date().toISOString());

    const created = db.prepare('SELECT * FROM questions WHERE id = ?').get(info.lastInsertRowid);
    return res.status(201).json({ question: getQuestionWithDetails(created) });
  });

  router.put('/admin/questions/:id', (req, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM questions WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: 'Question not found.' });

    const title = req.body?.title !== undefined ? String(req.body.title).trim() : existing.title;
    const bodyText =
      req.body?.body_text !== undefined ? String(req.body.body_text).trim() : existing.body_text;
    const categoryTag =
      req.body?.category_tag !== undefined
        ? String(req.body.category_tag).trim() || 'ALL'
        : existing.category_tag;
    const isActive =
      req.body?.is_active !== undefined ? (req.body.is_active ? 1 : 0) : existing.is_active;

    if (!title || !bodyText) {
      return res.status(400).json({ error: 'Question Title and Statement are required.' });
    }
    if (title.length > 250 || bodyText.length > 100_000 || categoryTag.length > 60) {
      return res.status(400).json({ error: 'Question field exceeds maximum allowed length.' });
    }

    db.prepare(
      `UPDATE questions SET title = ?, body_text = ?, category_tag = ?, is_active = ? WHERE id = ?`
    ).run(title, bodyText, categoryTag, isActive, id);

    const updated = db.prepare('SELECT * FROM questions WHERE id = ?').get(id);
    return res.json({ question: getQuestionWithDetails(updated) });
  });

  router.delete('/admin/questions/:id', (req, res) => {
    const id = Number(req.params.id);
    const mediaRows = db
      .prepare('SELECT stored_name FROM question_media WHERE question_id = ?')
      .all(id);
    const info = db.prepare('DELETE FROM questions WHERE id = ?').run(id);
    if (info.changes === 0) return res.status(404).json({ error: 'Question not found.' });

    for (const m of mediaRows) {
      try {
        safeUnlink(resolveSafePath(config.QUESTION_MEDIA_DIR, m.stored_name));
      } catch {
        // ignore
      }
    }
    return res.json({ ok: true });
  });

  const questionMediaUpload = multer({
    storage: multer.diskStorage({
      destination: (req, file, cb) => {
        ensureDir(config.QUESTION_MEDIA_DIR);
        cb(null, config.QUESTION_MEDIA_DIR);
      },
      filename: (req, file, cb) => {
        const ext = sanitizeExtension(file.originalname);
        cb(null, `${crypto.randomUUID()}${ext}`);
      },
    }),
    limits: {
      fileSize: 500 * 1024 * 1024, // 500 MB per media file
      files: 10,
    },
    fileFilter: (req, file, cb) => {
      const ext = sanitizeExtension(file.originalname);
      const allowedImg = ['.png', '.jpg', '.jpeg', '.webp', '.gif'];
      const allowedVid = ['.mp4', '.webm', '.mov', '.ogg', '.m4v'];
      if (allowedImg.includes(ext) || allowedVid.includes(ext)) {
        return cb(null, true);
      }
      return cb(
        new Error('Only image (PNG, JPG, WebP, GIF) and video (MP4, WebM, MOV, OGG) attachments are allowed.')
      );
    },
  });

  router.post('/admin/questions/:id/media', (req, res) => {
    const questionId = Number(req.params.id);
    const question = db.prepare('SELECT * FROM questions WHERE id = ?').get(questionId);
    if (!question) return res.status(404).json({ error: 'Question not found.' });

    questionMediaUpload.array('media', 10)(req, res, (err) => {
      if (err) {
        if (Array.isArray(req.files)) {
          for (const f of req.files) safeUnlink(f.path);
        }
        if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
          return res.status(413).json({ error: 'Media attachment exceeds the 500 MB limit.' });
        }
        return res.status(400).json({ error: err.message || 'Media upload failed.' });
      }

      const files = req.files || [];
      if (files.length === 0) {
        return res.status(400).json({ error: 'Please select at least one image or video file.' });
      }

      // Defense-in-depth magic-byte verification
      for (const f of files) {
        const ext = sanitizeExtension(f.originalname);
        if (!verifyMediaMagicBytes(f.path, ext)) {
          for (const all of files) safeUnlink(all.path);
          return res.status(400).json({
            error: `File "${sanitizeOriginalFilename(f.originalname)}" does not match a valid ${ext} media signature.`,
          });
        }
      }

      const insertMedia = db.prepare(
        `INSERT INTO question_media (
          question_id, media_type, original_name, stored_name, mime_type, size_bytes
        ) VALUES (?, ?, ?, ?, ?, ?)`
      );

      const added = [];
      for (const f of files) {
        const ext = sanitizeExtension(f.originalname);
        const mediaType = ['.mp4', '.webm', '.mov', '.ogg', '.m4v'].includes(ext)
          ? 'video'
          : 'image';
        const safeOrig = sanitizeOriginalFilename(f.originalname);
        const mime = inferInlineMime(safeOrig, f.mimetype);
        const info = insertMedia.run(
          questionId,
          mediaType,
          safeOrig,
          f.filename,
          mime,
          f.size
        );
        added.push({
          id: info.lastInsertRowid,
          question_id: questionId,
          media_type: mediaType,
          original_name: safeOrig,
          mime_type: mime,
          size_bytes: f.size,
          url: `/api/media/${info.lastInsertRowid}`,
        });
      }

      return res.status(201).json({
        media: added,
        question: getQuestionWithDetails(question),
      });
    });
  });

  router.delete('/admin/media/:mediaId', (req, res) => {
    const mediaId = Number(req.params.mediaId);
    const media = db.prepare('SELECT * FROM question_media WHERE id = ?').get(mediaId);
    if (!media) return res.status(404).json({ error: 'Media attachment not found.' });

    db.prepare('DELETE FROM question_media WHERE id = ?').run(mediaId);
    try {
      safeUnlink(resolveSafePath(config.QUESTION_MEDIA_DIR, media.stored_name));
    } catch {
      // ignore
    }
    return res.json({ ok: true });
  });

  // =========================================================================
  // 6. Post-Exam Archives, Streaming ZIP Exports & Safe Submission Inspector
  // =========================================================================
  router.get('/admin/archives', (req, res) => {
    const nowMs = Date.now();
    const batches = db
      .prepare('SELECT * FROM exam_batches ORDER BY exam_date DESC, start_time ASC, id ASC')
      .all()
      .map((b) => enrichBatch(b, nowMs));

    const groupsMap = new Map();
    for (const b of batches) {
      if (!groupsMap.has(b.exam_date)) {
        groupsMap.set(b.exam_date, {
          exam_date: b.exam_date,
          batches: [],
          total_logged_in: 0,
          total_submitted: 0,
          total_files: 0,
        });
      }
      const g = groupsMap.get(b.exam_date);
      g.batches.push(b);
      g.total_logged_in += b.stats.logged_in;
      g.total_submitted += b.stats.submitted;
      g.total_files += b.stats.file_count;
    }

    return res.json({ archives: Array.from(groupsMap.values()) });
  });

  router.get('/admin/batches/:batchId/report-csv', (req, res) => {
    const batchId = Number(req.params.batchId);
    const batch = db.prepare('SELECT * FROM exam_batches WHERE id = ?').get(batchId);
    if (!batch) return res.status(404).json({ error: 'Batch not found.' });

    const { rows } = buildBatchMonitorRows(db, batch);
    const csv = buildBatchCsv(rows, false);
    const fname = `${sanitizeFolderName(batch.exam_date)}_${sanitizeFolderName(batch.batch_name)}_report.csv`;

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${fname}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.send(csv);
  });

  router.get('/admin/batches/:batchId/export-zip', (req, res) => {
    const batchId = Number(req.params.batchId);
    const batch = db.prepare('SELECT * FROM exam_batches WHERE id = ?').get(batchId);
    if (!batch) return res.status(404).json({ error: 'Batch not found.' });

    const { rows } = buildBatchMonitorRows(db, batch);
    const csv = buildBatchCsv(rows, false);
    const zipFilename = `${sanitizeFolderName(batch.exam_date)}_${sanitizeFolderName(batch.batch_name)}.zip`;

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${zipFilename}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');

    const archive = createZipArchive({ zlib: { level: 1 } });
    archive.on('error', (err) => {
      if (!res.headersSent) res.status(500).json({ error: 'Archive generation failed.' });
      else res.end();
    });
    res.on('close', () => {
      if (!archive.finalized) archive.abort();
    });

    archive.pipe(res);
    archive.append(csv, { name: 'batch_report.csv' });

    const subMap = new Map();
    const rawSubs = db
      .prepare('SELECT * FROM submissions WHERE batch_id = ? ORDER BY submitted_at ASC, id ASC')
      .all(batch.id);
    for (const s of rawSubs) {
      if (!subMap.has(s.reg_number)) subMap.set(s.reg_number, []);
      subMap.get(s.reg_number).push(s);
    }

    for (const r of rows) {
      const files = subMap.get(r.reg_number) || [];
      if (files.length === 0) continue;
      const folder = makeStudentFolderName(r);
      const usedNames = new Set();
      for (const f of files) {
        try {
          const absPath = resolveSafePath(config.SUBMISSIONS_DIR, f.stored_name);
          if (fs.existsSync(absPath)) {
            const entryName = deduplicateFilename(usedNames, f.original_name);
            archive.file(absPath, { name: `${folder}/${entryName}` });
          }
        } catch {
          // Skip unsafe/missing files safely
        }
      }
    }

    archive.finalize();
  });

  router.get('/admin/archives/:examDate/export-zip', (req, res) => {
    const examDate = String(req.params.examDate || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(examDate)) {
      return res.status(400).json({ error: 'Invalid exam date format (expected YYYY-MM-DD).' });
    }

    const batches = db
      .prepare('SELECT * FROM exam_batches WHERE exam_date = ? ORDER BY start_time ASC, id ASC')
      .all(examDate);

    if (batches.length === 0) {
      return res.status(404).json({ error: `No batches found for ${examDate}.` });
    }

    const zipFilename = `${examDate}_All_Batches_Archive.zip`;
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${zipFilename}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');

    const archive = createZipArchive({ zlib: { level: 1 } });
    archive.on('error', () => {
      if (!res.headersSent) res.status(500).json({ error: 'Archive generation failed.' });
      else res.end();
    });
    res.on('close', () => {
      if (!archive.finalized) archive.abort();
    });

    archive.pipe(res);

    const masterLines = [
      'Batch_Name,Roll_No,Reg_Number,Student_Name,Section,PC_IP,Assigned_Question_ID,Assigned_Question_Title,Login_Time,Status,Submitted_Files,Submission_Time',
    ];
    const usedBatchFolders = new Set();

    for (const batch of batches) {
      const { rows } = buildBatchMonitorRows(db, batch);
      const batchCsv = buildBatchCsv(rows, false);

      let folderName = sanitizeFolderName(batch.batch_name, `Batch_${batch.id}`);
      if (usedBatchFolders.has(folderName.toLowerCase())) {
        let suffix = 2;
        while (usedBatchFolders.has(`${folderName}_${suffix}`.toLowerCase())) suffix += 1;
        folderName = `${folderName}_${suffix}`;
      }
      usedBatchFolders.add(folderName.toLowerCase());

      archive.append(batchCsv, { name: `${folderName}/batch_report.csv` });

      for (const r of rows) {
        const fileList = r.submissions.map((f) => f.original_name).join('; ');
        masterLines.push(
          [
            batch.batch_name,
            r.roll_no,
            r.reg_number,
            r.full_name,
            r.section,
            r.bound_ip,
            r.assigned_question_id || '',
            r.assigned_question_title,
            r.login_at || '',
            r.status,
            fileList,
            r.last_submitted_at || '',
          ]
            .map(csvEscape)
            .join(',')
        );
      }

      const rawSubs = db
        .prepare('SELECT * FROM submissions WHERE batch_id = ? ORDER BY submitted_at ASC, id ASC')
        .all(batch.id);
      const subMap = new Map();
      for (const s of rawSubs) {
        if (!subMap.has(s.reg_number)) subMap.set(s.reg_number, []);
        subMap.get(s.reg_number).push(s);
      }

      for (const r of rows) {
        const files = subMap.get(r.reg_number) || [];
        if (files.length === 0) continue;
        const studentFolder = makeStudentFolderName(r);
        const usedNames = new Set();
        for (const f of files) {
          try {
            const absPath = resolveSafePath(config.SUBMISSIONS_DIR, f.stored_name);
            if (fs.existsSync(absPath)) {
              const entryName = deduplicateFilename(usedNames, f.original_name);
              archive.file(absPath, { name: `${folderName}/${studentFolder}/${entryName}` });
            }
          } catch {
            // ignore
          }
        }
      }
    }

    archive.append(masterLines.join('\r\n') + '\r\n', { name: 'full_day_master_report.csv' });
    archive.finalize();
  });

  // ---- Safe In-Browser Submission Inspector & Download ----
  router.get('/admin/batches/:batchId/students/:regNumber/detail', (req, res) => {
    const batchId = Number(req.params.batchId);
    const regNumber = normalizeRegNumber(req.params.regNumber);

    const batch = db.prepare('SELECT * FROM exam_batches WHERE id = ?').get(batchId);
    if (!batch) return res.status(404).json({ error: 'Batch not found.' });

    const session = db
      .prepare('SELECT * FROM student_sessions WHERE batch_id = ? AND reg_number = ?')
      .get(batchId, regNumber);

    const rosterStudent = db
      .prepare('SELECT * FROM students WHERE reg_number = ?')
      .get(regNumber);

    const question = session?.assigned_question_id
      ? db.prepare('SELECT * FROM questions WHERE id = ?').get(session.assigned_question_id)
      : null;

    const submissions = db
      .prepare(
        `SELECT id, batch_id, reg_number, question_id, original_name, mime_type, size_bytes, submitted_at
         FROM submissions
         WHERE batch_id = ? AND reg_number = ?
         ORDER BY submitted_at ASC, id ASC`
      )
      .all(batchId, regNumber)
      .map((s) => ({
        ...s,
        preview_kind: getPreviewKind(s.original_name),
        preview_url: `/api/admin/submissions/${s.id}/preview`,
        download_url: `/api/admin/submissions/${s.id}/download`,
      }));

    return res.json({
      batch: serializeBatchPublic(batch, Date.now()),
      student: {
        reg_number: regNumber,
        full_name: rosterStudent?.full_name || session?.student_name_snapshot || '',
        roll_no: rosterStudent?.roll_no || session?.roll_no_snapshot || '',
        section: rosterStudent?.section || session?.section_snapshot || '',
        bound_ip: session?.bound_ip || '',
        login_at: session?.login_at || null,
        is_online: Boolean(session?.is_online),
        session_id: session?.id || null,
      },
      question: question ? getQuestionWithDetails(question) : null,
      submissions,
    });
  });

  router.get('/admin/submissions/:id/download', (req, res) => {
    const id = Number(req.params.id);
    const sub = db.prepare('SELECT * FROM submissions WHERE id = ?').get(id);
    if (!sub) return res.status(404).json({ error: 'Submission file not found.' });

    let absPath;
    try {
      absPath = resolveSafePath(config.SUBMISSIONS_DIR, sub.stored_name);
    } catch {
      return res.status(400).json({ error: 'Invalid file path.' });
    }

    return streamWithRange(req, res, absPath, 'application/octet-stream', sub.original_name, {
      disposition: 'attachment',
      forceNoSniff: true,
    });
  });

  router.get('/admin/submissions/:id/preview', (req, res) => {
    const id = Number(req.params.id);
    const sub = db.prepare('SELECT * FROM submissions WHERE id = ?').get(id);
    if (!sub) return res.status(404).json({ error: 'Submission file not found.' });

    let absPath;
    try {
      absPath = resolveSafePath(config.SUBMISSIONS_DIR, sub.stored_name);
    } catch {
      return res.status(400).json({ error: 'Invalid file path.' });
    }

    if (!fs.existsSync(absPath)) {
      return res.status(404).json({ error: 'Submission file is missing from server storage.' });
    }

    const kind = getPreviewKind(sub.original_name);
    if (kind === 'text') {
      try {
        const preview = readTextPreview(absPath, config.MAX_TEXT_PREVIEW_BYTES);
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Content-Security-Policy', PREVIEW_SANDBOX_CSP);
        res.setHeader('X-Preview-Truncated', String(preview.truncated));
        res.setHeader('X-Preview-Total-Bytes', String(preview.totalBytes));
        return res.send(preview.text);
      } catch {
        return res.status(500).json({ error: 'Failed to read text preview.' });
      }
    }

    if (kind === 'image' || kind === 'video' || kind === 'pdf') {
      const mime = inferInlineMime(sub.original_name, sub.mime_type);
      return streamWithRange(req, res, absPath, mime, sub.original_name, {
        disposition: 'inline',
        forceNoSniff: true,
        cspHeader: PREVIEW_SANDBOX_CSP,
      });
    }

    return res.status(415).json({
      error: 'Binary or Office document cannot be safely previewed in-browser. Please download to inspect.',
      preview_kind: 'binary',
      download_url: `/api/admin/submissions/${sub.id}/download`,
    });
  });

  // =========================================================================
  // 7. Examiner Audit Logs
  // =========================================================================
  router.get('/admin/audit-logs', (req, res) => {
    const limit = Math.min(200, Math.max(10, Number(req.query.limit) || 50));
    const logs = db
      .prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT ?')
      .all(limit);
    return res.json({ logs });
  });

  return router;
}

module.exports = { createAdminRouter };
