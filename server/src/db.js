const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');
const path = require('path');
const fs = require('fs');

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
      require_roster INTEGER NOT NULL DEFAULT 0,
      section_filter TEXT NOT NULL DEFAULT '',
      reg_range_start TEXT NOT NULL DEFAULT '',
      reg_range_end TEXT NOT NULL DEFAULT '',
      question_tag TEXT NOT NULL DEFAULT 'ALL',
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      max_upload_mb INTEGER NOT NULL DEFAULT 250,
      allow_resubmit INTEGER NOT NULL DEFAULT 1,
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

    CREATE INDEX IF NOT EXISTS idx_students_section ON students(section);
    CREATE INDEX IF NOT EXISTS idx_students_roll ON students(roll_no);
    CREATE INDEX IF NOT EXISTS idx_batches_date ON exam_batches(exam_date);
    CREATE INDEX IF NOT EXISTS idx_batches_status ON exam_batches(status);
    CREATE INDEX IF NOT EXISTS idx_questions_tag_active ON questions(category_tag, is_active);
    CREATE INDEX IF NOT EXISTS idx_question_media_qid ON question_media(question_id);
    CREATE INDEX IF NOT EXISTS idx_sessions_batch_online ON student_sessions(batch_id, is_online);
    CREATE INDEX IF NOT EXISTS idx_sessions_batch_q ON student_sessions(batch_id, assigned_question_id);
    CREATE INDEX IF NOT EXISTS idx_submissions_batch_reg ON submissions(batch_id, reg_number);
  `);

  const now = new Date().toISOString();

  // Seed default admin account if no admins exist
  const adminCount = db.prepare('SELECT COUNT(*) AS cnt FROM admins').get().cnt;
  if (adminCount === 0) {
    const hash = bcrypt.hashSync(config.ADMIN_PASSWORD, 10);
    db.prepare(
      'INSERT INTO admins (username, password_hash, created_at) VALUES (?, ?, ?)'
    ).run(config.ADMIN_USERNAME, hash, now);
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

module.exports = { initDatabase };
