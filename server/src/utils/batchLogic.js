const crypto = require('crypto');

function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildRegPrefixRegex(prefix) {
  const cleanPrefix = String(prefix || '2609').trim().toUpperCase();
  return new RegExp(`^${escapeRegex(cleanPrefix)}[A-Za-z0-9]{2,12}$`);
}

function normalizeRegNumber(reg) {
  return String(reg || '').trim().toUpperCase();
}

/**
 * Compute live effective batch status from stored manual status + server clock.
 * - 'ended': manually ended OR past end_time
 * - 'paused': manually paused (and not yet ended)
 * - 'active': manually active (and before end_time) OR scheduled within [start_time, end_time)
 * - 'waiting': scheduled before start_time
 */
function computeEffectiveBatchStatus(batch, nowMs = Date.now()) {
  if (!batch) return 'ended';
  const startMs = Date.parse(batch.start_time);
  const endMs = Date.parse(batch.end_time);

  if (batch.status === 'ended') return 'ended';
  if (!isNaN(endMs) && nowMs >= endMs) return 'ended';
  if (batch.status === 'paused') return 'paused';
  if (batch.status === 'active') return 'active';
  if (!isNaN(startMs) && nowMs >= startMs) return 'active';
  return 'waiting';
}

function serializeBatchPublic(batch, nowMs = Date.now()) {
  if (!batch) return null;
  return {
    id: batch.id,
    exam_date: batch.exam_date,
    batch_name: batch.batch_name,
    exam_title: batch.exam_title,
    subject_code: batch.subject_code,
    reg_prefix: batch.reg_prefix,
    require_roster: Boolean(batch.require_roster),
    section_filter: batch.section_filter || '',
    reg_range_start: batch.reg_range_start || '',
    reg_range_end: batch.reg_range_end || '',
    question_tag: batch.question_tag || 'ALL',
    start_time: batch.start_time,
    end_time: batch.end_time,
    max_upload_mb: batch.max_upload_mb,
    allow_resubmit: Boolean(batch.allow_resubmit),
    status: batch.status,
    effective_status: computeEffectiveBatchStatus(batch, nowMs),
    created_at: batch.created_at,
  };
}

/**
 * Automatically resolve the single batch students should enter when visiting `/`.
 * Priority:
 *  1) Currently active batch (earliest start_time if multiple)
 *  2) Currently paused batch (earliest start_time)
 *  3) Next upcoming scheduled batch whose start_time is today (same local YYYY-MM-DD as now)
 */
function resolveCurrentStudentBatch(db, nowMs = Date.now()) {
  const batches = db
    .prepare(
      `SELECT * FROM exam_batches
       WHERE status != 'ended'
       ORDER BY start_time ASC, id ASC`
    )
    .all();

  let active = null;
  let paused = null;
  let nextToday = null;
  let nextAny = null;

  const nowDate = new Date(nowMs);
  const localToday = [
    nowDate.getFullYear(),
    String(nowDate.getMonth() + 1).padStart(2, '0'),
    String(nowDate.getDate()).padStart(2, '0'),
  ].join('-');
  const utcToday = nowDate.toISOString().slice(0, 10);

  for (const b of batches) {
    const eff = computeEffectiveBatchStatus(b, nowMs);
    if (eff === 'ended') continue;
    if (eff === 'active' && !active) {
      active = b;
    } else if (eff === 'paused' && !paused) {
      paused = b;
    } else if (eff === 'waiting') {
      if ((b.exam_date === localToday || b.exam_date === utcToday) && !nextToday) {
        nextToday = b;
      }
      if (!nextAny) nextAny = b;
    }
  }

  return active || paused || nextToday || null;
}

/**
 * Compare two registration numbers naturally (so 260909 < 2609100).
 */
function compareRegNumbers(a, b) {
  return String(a).localeCompare(String(b), 'en', { numeric: true, sensitivity: 'base' });
}

function matchesBatchRange(regNumber, batch) {
  const norm = normalizeRegNumber(regNumber);
  const start = normalizeRegNumber(batch.reg_range_start);
  const end = normalizeRegNumber(batch.reg_range_end);

  if (start && compareRegNumbers(norm, start) < 0) {
    return false;
  }
  if (end && compareRegNumbers(norm, end) > 0) {
    return false;
  }
  return true;
}

function matchesBatchRosterConstraints(student, regNumber, batch) {
  if (!matchesBatchRange(regNumber, batch)) {
    return false;
  }
  const sectionFilter = String(batch.section_filter || '').trim().toLowerCase();
  if (batch.require_roster) {
    if (!student) return false;
    if (sectionFilter && String(student.section || '').trim().toLowerCase() !== sectionFilter) {
      return false;
    }
    return true;
  }
  // Open prefix mode: still honor section_filter only if student is in roster?
  // No, in Open Prefix Mode unregistered students can log in unless restricted by reg_range.
  return true;
}

/**
 * Get roster students eligible for a batch (used for KPI Expected count & Absent rows).
 */
function getEligibleRosterStudents(db, batch) {
  const allStudents = db
    .prepare('SELECT * FROM students ORDER BY roll_no ASC, reg_number ASC')
    .all();

  const sectionFilter = String(batch.section_filter || '').trim().toLowerCase();
  return allStudents.filter((s) => {
    if (sectionFilter && String(s.section || '').trim().toLowerCase() !== sectionFilter) {
      return false;
    }
    return matchesBatchRange(s.reg_number, batch);
  });
}

/**
 * Atomically assign a random active question matching batch.question_tag,
 * weighted toward the least-assigned questions in this batch.
 * Never overwrites an already-assigned question.
 */
function assignQuestionAtomically(db, batch, regNumber) {
  const normReg = normalizeRegNumber(regNumber);
  const tag = String(batch.question_tag || 'ALL').trim();

  const tx = db.transaction(() => {
    const session = db
      .prepare('SELECT * FROM student_sessions WHERE batch_id = ? AND reg_number = ?')
      .get(batch.id, normReg);

    if (!session) {
      const err = new Error('Student session not found');
      err.statusCode = 404;
      throw err;
    }

    if (session.assigned_question_id) {
      return session.assigned_question_id;
    }

    let candidates;
    if (tag.toUpperCase() === 'ALL') {
      candidates = db
        .prepare(
          `SELECT q.id,
                  COUNT(ss.id) AS assign_count
           FROM questions q
           LEFT JOIN student_sessions ss
             ON ss.assigned_question_id = q.id AND ss.batch_id = ?
           WHERE q.is_active = 1
           GROUP BY q.id`
        )
        .all(batch.id);
    } else {
      candidates = db
        .prepare(
          `SELECT q.id,
                  COUNT(ss.id) AS assign_count
           FROM questions q
           LEFT JOIN student_sessions ss
             ON ss.assigned_question_id = q.id AND ss.batch_id = ?
           WHERE q.is_active = 1
             AND UPPER(TRIM(q.category_tag)) = UPPER(TRIM(?))
           GROUP BY q.id`
        )
        .all(batch.id, tag);
    }

    if (!candidates || candidates.length === 0) {
      const err = new Error(
        `No active questions available for batch tag "${tag}". Please contact the Examiner.`
      );
      err.statusCode = 404;
      throw err;
    }

    let minCount = Infinity;
    for (const c of candidates) {
      if (c.assign_count < minCount) minCount = c.assign_count;
    }

    const leastAssigned = candidates.filter((c) => c.assign_count === minCount);
    const chosen = leastAssigned[crypto.randomInt(0, leastAssigned.length)];

    db.prepare('UPDATE student_sessions SET assigned_question_id = ? WHERE id = ?').run(
      chosen.id,
      session.id
    );

    return chosen.id;
  });

  return tx.immediate();
}

module.exports = {
  escapeRegex,
  buildRegPrefixRegex,
  normalizeRegNumber,
  computeEffectiveBatchStatus,
  serializeBatchPublic,
  resolveCurrentStudentBatch,
  compareRegNumbers,
  matchesBatchRange,
  matchesBatchRosterConstraints,
  getEligibleRosterStudents,
  assignQuestionAtomically,
};
