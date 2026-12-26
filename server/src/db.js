const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');
const path = require('path');
const fs = require('fs');

function ensureColumn(db, tableName, columnName, columnDef) {
  const cols = db.prepare(`PRAGMA table_info(${tableName})`).all();
  if (!cols.some((c) => c.name === columnName)) {
    db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${columnDef}`);
    return true;
  }
  return false;
}

function initDatabase(config) {
  const dir = path.dirname(config.DB_PATH);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new Database(config.DB_PATH);

  // Required SQLite pragmas for 100+ concurrent LAN users
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('busy_timeout = 5000');
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS admins (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      token_version INTEGER NOT NULL DEFAULT 1,
      using_default_password INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS institution_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      college_name TEXT NOT NULL,
      department_name TEXT NOT NULL,
      default_reg_prefix TEXT NOT NULL DEFAULT '2609',
      default_max_upload_mb INTEGER NOT NULL DEFAULT 250,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS students (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      reg_number TEXT NOT NULL UNIQUE,
      roll_no TEXT NOT NULL DEFAULT '',
      full_name TEXT NOT NULL,
      section TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS exam_batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      exam_date TEXT NOT NULL,
      batch_name TEXT NOT NULL,
      exam_title TEXT NOT NULL,
      subject_code TEXT NOT NULL DEFAULT '',
      reg_prefix TEXT NOT NULL DEFAULT '2609',
      require_roster INTEGER NOT NULL DEFAULT 1,
      section_filter TEXT NOT NULL DEFAULT '',
      reg_range_start TEXT NOT NULL DEFAULT '',
      reg_range_end TEXT NOT NULL DEFAULT '',
      question_tag TEXT NOT NULL DEFAULT 'ALL',
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      max_upload_mb INTEGER NOT NULL DEFAULT 250,
      allow_resubmit INTEGER NOT NULL DEFAULT 1,
      access_pin_hash TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'active', 'paused', 'ended')),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS questions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      body_text TEXT NOT NULL,
      category_tag TEXT NOT NULL DEFAULT 'ALL',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS question_media (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      question_id INTEGER NOT NULL,
      media_type TEXT NOT NULL CHECK (media_type IN ('image', 'video')),
      original_name TEXT NOT NULL,
      stored_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      FOREIGN KEY (question_id) REFERENCES questions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS student_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      batch_id INTEGER NOT NULL,
      reg_number TEXT NOT NULL,
      bound_ip TEXT,
      assigned_question_id INTEGER,
      student_name_snapshot TEXT NOT NULL DEFAULT '',
      roll_no_snapshot TEXT NOT NULL DEFAULT '',
      section_snapshot TEXT NOT NULL DEFAULT '',
      token_version INTEGER NOT NULL DEFAULT 1,
      login_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      is_online INTEGER NOT NULL DEFAULT 1,
      UNIQUE(batch_id, reg_number),
      FOREIGN KEY (batch_id) REFERENCES exam_batches(id) ON DELETE CASCADE,
      FOREIGN KEY (assigned_question_id) REFERENCES questions(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS submissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      batch_id INTEGER NOT NULL,
      reg_number TEXT NOT NULL,
      question_id INTEGER,
      original_name TEXT NOT NULL,
      stored_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      submitted_at TEXT NOT NULL,
      FOREIGN KEY (batch_id) REFERENCES exam_batches(id) ON DELETE CASCADE,
      FOREIGN KEY (question_id) REFERENCES questions(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      admin_id INTEGER,
      admin_username TEXT NOT NULL DEFAULT '',
      action TEXT NOT NULL,
      target_type TEXT NOT NULL DEFAULT '',
      target_id TEXT NOT NULL DEFAULT '',
      details TEXT NOT NULL DEFAULT '',
      ip_address TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_students_section ON students(section);
    CREATE INDEX IF NOT EXISTS idx_students_roll ON students(roll_no);
    CREATE INDEX IF NOT EXISTS idx_batches_date ON exam_batches(exam_date);
    CREATE INDEX IF NOT EXISTS idx_batches_status ON exam_batches(status);
    CREATE INDEX IF NOT EXISTS idx_questions_tag_active ON questions(category_tag, is_active);
    CREATE INDEX IF NOT EXISTS idx_question_media_qid ON question_media(question_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_batch_online ON student_sessions(batch_id, is_online);
    CREATE INDEX IF NOT EXISTS idx_sessions_batch_q ON student_sessions(batch_id, assigned_question_id);
    CREATE INDEX IF NOT EXISTS idx_submissions_batch_reg ON submissions(batch_id, reg_number);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);
  `);

  // Safe migrations for existing databases created prior to hardening update
  ensureColumn(db, 'admins', 'token_version', 'INTEGER NOT NULL DEFAULT 1');
  const addedDefaultPwCol = ensureColumn(
    db,
    'admins',
    'using_default_password',
    'INTEGER NOT NULL DEFAULT 0'
  );
  if (addedDefaultPwCol) {
    const existingAdmins = db.prepare('SELECT id, password_hash FROM admins').all();
    const markDefault = db.prepare('UPDATE admins SET using_default_password = 1 WHERE id = ?');
    for (const a of existingAdmins) {
      if (bcrypt.compareSync('Admin@2026', a.password_hash)) {
        markDefault.run(a.id);
      }
    }
  }
  ensureColumn(db, 'exam_batches', 'access_pin_hash', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'student_sessions', 'student_name_snapshot', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'student_sessions', 'roll_no_snapshot', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'student_sessions', 'section_snapshot', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'student_sessions', 'token_version', 'INTEGER NOT NULL DEFAULT 1');

  const now = new Date().toISOString();

  // Seed default admin account if no admins exist
  const adminCount = db.prepare('SELECT COUNT(*) AS cnt FROM admins').get().cnt;
  if (adminCount === 0) {
    const hash = bcrypt.hashSync(config.ADMIN_PASSWORD, 10);
    const isDefault = config.ADMIN_PASSWORD === 'Admin@2026' ? 1 : 0;
    db.prepare(
      'INSERT INTO admins (username, password_hash, token_version, using_default_password, created_at) VALUES (?, ?, 1, ?, ?)'
    ).run(config.ADMIN_USERNAME, hash, isDefault, now);
  }

  // Seed singleton institution settings row
  const settingsRow = db.prepare('SELECT id FROM institution_settings WHERE id = 1').get();
  if (!settingsRow) {
    db.prepare(
      `INSERT INTO institution_settings (
        id, college_name, department_name, default_reg_prefix, default_max_upload_mb, updated_at
      ) VALUES (1, ?, ?, ?, ?, ?)`
    ).run(
      config.DEFAULT_COLLEGE_NAME,
      config.DEFAULT_DEPARTMENT_NAME,
      config.DEFAULT_REG_PREFIX,
      config.DEFAULT_MAX_UPLOAD_MB,
      now
    );
  }

  return db;
}

function logAuditEvent(db, { admin, action, targetType = '', targetId = '', details = '', ip = '' }) {
  try {
    db.prepare(
      `INSERT INTO audit_logs (admin_id, admin_username, action, target_type, target_id, details, ip_address, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      admin?.id || null,
      admin?.username || '',
      String(action || '').slice(0, 80),
      String(targetType || '').slice(0, 40),
      String(targetId ?? '').slice(0, 80),
      String(details || '').slice(0, 500),
      String(ip || '').slice(0, 64),
      new Date().toISOString()
    );
  } catch {
    // Audit logging must not crash main request path
  }
}

module.exports = { initDatabase, logAuditEvent };
