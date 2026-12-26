const express = require('express');
const { resolveCurrentStudentBatch, serializeBatchLoginView } = require('../utils/batchLogic');

function createPublicRouter(db) {
  const router = express.Router();

  // Authoritative server clock for synchronized client countdown timers
  router.get('/time', (req, res) => {
    const nowMs = Date.now();
    res.json({
      serverTime: new Date(nowMs).toISOString(),
      epochMs: nowMs,
    });
  });

  // Minimal public branding + auto-resolved current/next-today batch (no internal tags/ranges exposed)
  router.get('/public/status', (req, res) => {
    const nowMs = Date.now();
    const settings = db
      .prepare(
        'SELECT college_name, department_name, default_reg_prefix, default_max_upload_mb FROM institution_settings WHERE id = 1'
      )
      .get();

    const currentBatch = resolveCurrentStudentBatch(db, nowMs);

    res.json({
      serverTime: new Date(nowMs).toISOString(),
      epochMs: nowMs,
      institution: settings || {
        college_name: 'Institute of Engineering & Technology',
        department_name: 'Department of Computer Science & Engineering',
        default_reg_prefix: '2609',
        default_max_upload_mb: 250,
      },
      activeBatch: serializeBatchLoginView(currentBatch, nowMs),
    });
  });

  return router;
}

module.exports = { createPublicRouter };
