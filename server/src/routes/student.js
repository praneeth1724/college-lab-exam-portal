const express = require('express');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const { ensureDir } = require('../config');
const { getClientIp } = require('../utils/network');
const {
  computeEffectiveBatchStatus,
  assignQuestionAtomically,
  serializeBatchPublic,
} = require('../utils/batchLogic');
const {
  sanitizeExtension,
  sanitizeOriginalFilename,
  sanitizeFolderName,
  resolveSafePath,
  safeUnlink,
  hasEnoughDiskSpace,
  streamWithRange,
} = require('../utils/files');

function createStudentRouter(db, config, authMiddleware, socketApi) {
  const router = express.Router();

  function formatQuestionWithMedia(question) {
    const media = db
      .prepare(
        `SELECT id, question_id, media_type, original_name, mime_type, size_bytes
         FROM question_media
         WHERE question_id = ?
         ORDER BY id ASC`
      )
      .all(question.id)
      .map((m) => ({
        ...m,
        url: `/api/media/${m.id}`,
      }));

    return {
      id: question.id,
      title: question.title,
      body_text: question.body_text,
      category_tag: question.category_tag,
      media,
    };
  }

  // ---- Assigned Question Retrieval (Locked & Persistent) ----
  router.get('/student/question', authMiddleware.requireStudent, (req, res) => {
    const nowMs = Date.now();
    const effectiveStatus = computeEffectiveBatchStatus(req.batch, nowMs);

    if (effectiveStatus === 'waiting') {
      return res.status(403).json({
        error: 'Exam has not started',
        effective_status: 'waiting',
        start_time: req.batch.start_time,
      });
    }

    if (effectiveStatus === 'paused') {
      return res.status(403).json({
        error: 'Exam is currently paused by the Examiner. Please wait for it to resume.',
        effective_status: 'paused',
      });
    }

    let questionId = req.session.assigned_question_id;

    if (effectiveStatus === 'ended') {
      if (!questionId) {
        return res.status(403).json({
          error: 'Exam window closed',
          effective_status: 'ended',
        });
      }
    } else if (!questionId) {
      try {
        questionId = assignQuestionAtomically(db, req.batch, req.student.reg_number);
        socketApi?.emitMonitorUpdate(req.batch.id, {
          type: 'question_assigned',
          regNumber: req.student.reg_number,
          questionId,
        });
      } catch (err) {
        return res.status(err.statusCode || 500).json({ error: err.message });
      }
    }

    const question = db.prepare('SELECT * FROM questions WHERE id = ?').get(questionId);
    if (!question) {
      return res.status(404).json({
        error: 'Your assigned question could not be found. Please contact the Examiner.',
      });
    }

    return res.json({
      question: formatQuestionWithMedia(question),
      batch: serializeBatchPublic(req.batch, nowMs),
      locked: effectiveStatus === 'ended',
      serverTime: new Date(nowMs).toISOString(),
      epochMs: nowMs,
    });
  });

  // ---- HTTP Range Media Streaming (Blocked when waiting OR paused) ----
  router.get('/media/:mediaId', authMiddleware.optionalAdminOrStudent, (req, res) => {
    const mediaId = Number(req.params.mediaId);
    if (!Number.isInteger(mediaId) || mediaId <= 0) {
      return res.status(400).json({ error: 'Invalid media ID.' });
    }

    const media = db.prepare('SELECT * FROM question_media WHERE id = ?').get(mediaId);
    if (!media) {
      return res.status(404).json({ error: 'Media attachment not found.' });
    }

    if (!req.admin) {
      const effectiveStatus = computeEffectiveBatchStatus(req.batch, Date.now());
      if (effectiveStatus === 'waiting') {
        return res.status(403).json({ error: 'Exam has not started' });
      }
      if (effectiveStatus === 'paused') {
        return res.status(403).json({ error: 'Exam is currently paused by the Examiner.' });
      }
      if (req.session.assigned_question_id !== media.question_id) {
        return res.status(403).json({ error: 'You are not authorized to access this media file.' });
      }
    }

    let filePath;
    try {
      filePath = resolveSafePath(config.QUESTION_MEDIA_DIR, media.stored_name);
    } catch {
      return res.status(400).json({ error: 'Invalid media path.' });
    }

    return streamWithRange(req, res, filePath, media.mime_type, media.original_name, {
      disposition: 'inline',
      forceNoSniff: true,
    });
  });

  // ---- Student Submission Listing ----
  router.get('/student/submissions', authMiddleware.requireStudent, (req, res) => {
    const rows = db
      .prepare(
        `SELECT id, batch_id, reg_number, question_id, original_name, mime_type, size_bytes, submitted_at
         FROM submissions
         WHERE batch_id = ? AND reg_number = ?
         ORDER BY submitted_at ASC, id ASC`
      )
      .all(req.batch.id, req.student.reg_number);

    return res.json({
      submissions: rows,
      max_files: config.MAX_FILES_PER_STUDENT,
      allow_resubmit: Boolean(req.batch.allow_resubmit),
      max_upload_mb: req.batch.max_upload_mb,
      effective_status: computeEffectiveBatchStatus(req.batch, Date.now()),
    });
  });

  // ---- Universal File-Format Answer Upload (Disk Storage, Zero RAM Buffering) ----
  const submissionStorage = multer.diskStorage({
    destination: (req, file, cb) => {
      try {
        const safeDate = sanitizeFolderName(req.batch.exam_date, 'unknown_date');
        const dir = resolveSafePath(config.SUBMISSIONS_DIR, safeDate, `batch_${req.batch.id}`);
        ensureDir(dir);
        cb(null, dir);
      } catch (err) {
        cb(err);
      }
    },
    filename: (req, file, cb) => {
      const ext = sanitizeExtension(file.originalname);
      const safeReg = sanitizeFolderName(req.student.reg_number, 'student');
      const storedName = `${safeReg}_${crypto.randomUUID()}${ext}`;
      cb(null, storedName);
    },
  });

  function checkUploadEligibility(req, res, next) {
    const effectiveStatus = computeEffectiveBatchStatus(req.batch, Date.now());
    if (effectiveStatus === 'waiting') {
      return res.status(403).json({ error: 'Exam has not started' });
    }
    if (effectiveStatus === 'paused') {
      return res.status(403).json({ error: 'Exam is currently paused by the Examiner.' });
    }
    if (effectiveStatus === 'ended') {
      return res.status(403).json({ error: 'Exam window closed' });
    }
    if (!req.session.assigned_question_id) {
      return res.status(400).json({ error: 'No assigned question found yet. Reload your exam page.' });
    }
    if (!hasEnoughDiskSpace(config.SUBMISSIONS_DIR, config.MIN_FREE_DISK_MB)) {
      return res.status(507).json({
        error: 'Server storage is critically low. Please alert the Examiner immediately.',
      });
    }

    const existingCount = db
      .prepare('SELECT COUNT(*) AS cnt FROM submissions WHERE batch_id = ? AND reg_number = ?')
      .get(req.batch.id, req.student.reg_number).cnt;

    if (existingCount > 0 && !req.batch.allow_resubmit) {
      return res.status(403).json({
        error: 'Resubmission is disabled for this batch. Your previous submission is already locked.',
      });
    }

    if (existingCount >= config.MAX_FILES_PER_STUDENT) {
      return res.status(400).json({
        error: `Maximum of ${config.MAX_FILES_PER_STUDENT} files already uploaded. Delete an existing file before uploading a replacement.`,
      });
    }

    req._existingSubCount = existingCount;
    req._remainingFileSlots = req.batch.allow_resubmit
      ? config.MAX_FILES_PER_STUDENT - existingCount
      : config.MAX_FILES_PER_STUDENT;
    return next();
  }

  function runSubmissionMulter(req, res, next) {
    const maxBytes = Math.max(1, Number(req.batch.max_upload_mb) || 250) * 1024 * 1024;
    const uploader = multer({
      storage: submissionStorage,
      limits: {
        fileSize: maxBytes,
        files: req._remainingFileSlots,
      },
    }).array('files', req._remainingFileSlots);

    uploader(req, res, (err) => {
      if (err) {
        if (Array.isArray(req.files)) {
          for (const f of req.files) safeUnlink(f.path);
        }
        if (err instanceof multer.MulterError) {
          if (err.code === 'LIMIT_FILE_SIZE') {
            return res.status(413).json({
              error: `File exceeds the maximum allowed size of ${req.batch.max_upload_mb} MB.`,
            });
          }
          if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') {
            return res.status(400).json({
              error: `You can upload at most ${config.MAX_FILES_PER_STUDENT} files total (${req._remainingFileSlots} slot(s) remaining).`,
            });
          }
          return res.status(400).json({ error: err.message });
        }
        return res.status(500).json({ error: 'Upload failed while saving file to disk.' });
      }
      return next();
    });
  }

  router.post(
    '/student/submissions',
    authMiddleware.requireStudent,
    checkUploadEligibility,
    runSubmissionMulter,
    (req, res) => {
      const files = req.files || [];
      if (files.length === 0) {
        return res.status(400).json({ error: 'Please select at least one file to upload.' });
      }

      const clientIp = getClientIp(req);
      const nowIso = new Date().toISOString();

      const insertStmt = db.prepare(
        `INSERT INTO submissions (
          batch_id, reg_number, question_id, original_name, stored_name, mime_type, size_bytes, submitted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      );

      let insertedRows;
      let freshBatchId;
      try {
        const tx = db.transaction(() => {
          // Re-verify batch status, IP lock, token version, and allow_resubmit atomically at commit time
          const freshBatch = db.prepare('SELECT * FROM exam_batches WHERE id = ?').get(req.batch.id);
          if (!freshBatch) {
            const e = new Error('Examination batch no longer exists.');
            e.statusCode = 404;
            throw e;
          }
          const effectiveAfter = computeEffectiveBatchStatus(freshBatch, Date.now());
          if (effectiveAfter !== 'active') {
            const e = new Error(
              effectiveAfter === 'ended'
                ? 'Exam window closed while uploading. Your upload was not recorded.'
                : 'Exam is not currently accepting uploads.'
            );
            e.statusCode = 403;
            throw e;
          }

          const freshSession = db
            .prepare('SELECT * FROM student_sessions WHERE id = ?')
            .get(req.session.id);
          if (
            !freshSession ||
            !freshSession.bound_ip ||
            freshSession.bound_ip !== clientIp ||
            freshSession.token_version !== req.tokenVersion
          ) {
            const e = new Error(
              'Your terminal session was unlocked or signed out while uploading. Upload cancelled.'
            );
            e.statusCode = 401;
            throw e;
          }

          if (!freshSession.assigned_question_id) {
            const e = new Error('No assigned question found for your session.');
            e.statusCode = 400;
            throw e;
          }

          const currentCount = db
            .prepare('SELECT COUNT(*) AS cnt FROM submissions WHERE batch_id = ? AND reg_number = ?')
            .get(freshBatch.id, req.student.reg_number).cnt;

          // Fixes race condition where concurrent uploads bypass allow_resubmit = false
          if (currentCount > 0 && !freshBatch.allow_resubmit) {
            const e = new Error(
              'Resubmission is disabled for this batch. Your earlier submission is already locked.'
            );
            e.statusCode = 403;
            throw e;
          }

          if (currentCount + files.length > config.MAX_FILES_PER_STUDENT) {
            const e = new Error(`Maximum of ${config.MAX_FILES_PER_STUDENT} files exceeded.`);
            e.statusCode = 400;
            throw e;
          }

          const safeDate = sanitizeFolderName(freshBatch.exam_date, 'unknown_date');
          const relativePrefix = path.posix.join(safeDate, `batch_${freshBatch.id}`);
          freshBatchId = freshBatch.id;

          const created = [];
          for (const f of files) {
            const safeOrig = sanitizeOriginalFilename(f.originalname);
            const relStored = path.posix.join(relativePrefix, f.filename);
            const info = insertStmt.run(
              freshBatch.id,
              req.student.reg_number,
              freshSession.assigned_question_id,
              safeOrig,
              relStored,
              f.mimetype || 'application/octet-stream',
              f.size,
              nowIso
            );
            created.push({
              id: info.lastInsertRowid,
              batch_id: freshBatch.id,
              reg_number: req.student.reg_number,
              question_id: freshSession.assigned_question_id,
              original_name: safeOrig,
              mime_type: f.mimetype || 'application/octet-stream',
              size_bytes: f.size,
              submitted_at: nowIso,
            });
          }
          return created;
        });
        insertedRows = tx.immediate();
      } catch (err) {
        for (const f of files) safeUnlink(f.path);
        return res.status(err.statusCode || 400).json({ error: err.message });
      }

      const allSubmissions = db
        .prepare(
          `SELECT id, batch_id, reg_number, question_id, original_name, mime_type, size_bytes, submitted_at
           FROM submissions
           WHERE batch_id = ? AND reg_number = ?
           ORDER BY submitted_at ASC, id ASC`
        )
        .all(freshBatchId, req.student.reg_number);

      socketApi?.emitMonitorUpdate(freshBatchId, {
        type: 'submission_uploaded',
        regNumber: req.student.reg_number,
        fileCount: allSubmissions.length,
      });

      return res.status(201).json({
        uploaded: insertedRows,
        submissions: allSubmissions,
        serverTime: nowIso,
      });
    }
  );

  // ---- Delete Own Submission (Only if allow_resubmit & before end_time) ----
  router.delete('/student/submissions/:id', authMiddleware.requireStudent, (req, res) => {
    const subId = Number(req.params.id);
    if (!Number.isInteger(subId) || subId <= 0) {
      return res.status(400).json({ error: 'Invalid submission ID.' });
    }

    const effectiveStatus = computeEffectiveBatchStatus(req.batch, Date.now());
    if (effectiveStatus !== 'active') {
      return res.status(403).json({
        error: effectiveStatus === 'ended' ? 'Exam window closed' : 'Exam is not active.',
      });
    }

    if (!req.batch.allow_resubmit) {
      return res.status(403).json({
        error: 'Deleting or replacing submissions is disabled for this batch.',
      });
    }

    const sub = db
      .prepare('SELECT * FROM submissions WHERE id = ? AND batch_id = ? AND reg_number = ?')
      .get(subId, req.batch.id, req.student.reg_number);

    if (!sub) {
      return res.status(404).json({ error: 'Submission file not found.' });
    }

    db.prepare('DELETE FROM submissions WHERE id = ?').run(sub.id);
    try {
      const fullPath = resolveSafePath(config.SUBMISSIONS_DIR, sub.stored_name);
      safeUnlink(fullPath);
    } catch {
      // ignore
    }

    const remaining = db
      .prepare(
        `SELECT id, batch_id, reg_number, question_id, original_name, mime_type, size_bytes, submitted_at
         FROM submissions
         WHERE batch_id = ? AND reg_number = ?
         ORDER BY submitted_at ASC, id ASC`
      )
      .all(req.batch.id, req.student.reg_number);

    socketApi?.emitMonitorUpdate(req.batch.id, {
      type: 'submission_deleted',
      regNumber: req.student.reg_number,
      fileCount: remaining.length,
    });

    return res.json({ ok: true, submissions: remaining });
  });

  return router;
}

module.exports = { createStudentRouter };
