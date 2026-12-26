const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const dotenv = require('dotenv');

const ROOT_DIR = path.resolve(__dirname, '../..');
dotenv.config({ path: path.join(ROOT_DIR, '.env') });

function resolveFromRoot(p, fallbackRel) {
  if (!p || !String(p).trim()) {
    return path.resolve(ROOT_DIR, fallbackRel);
  }
  return path.isAbsolute(p) ? p : path.resolve(ROOT_DIR, p);
}

function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function loadJwtSecret(dataDir) {
  if (process.env.JWT_SECRET && process.env.JWT_SECRET.trim().length >= 16) {
    return process.env.JWT_SECRET.trim();
  }
  ensureDir(dataDir);
  const secretFile = path.join(dataDir, '.jwt_secret');
  if (fs.existsSync(secretFile)) {
    const existing = fs.readFileSync(secretFile, 'utf8').trim();
    if (existing.length >= 32) return existing;
  }
  const generated = crypto.randomBytes(48).toString('hex');
  try {
    fs.writeFileSync(secretFile, generated, { mode: 0o600 });
  } catch {
    fs.writeFileSync(secretFile, generated);
  }
  return generated;
}

function deriveRoleSecret(masterSecret, role) {
  return crypto
    .createHmac('sha256', masterSecret)
    .update(`lab-exam-portal:${role}:jwt`)
    .digest('hex');
}

function parseTrustProxy(val) {
  if (val === undefined || val === null || val === '') return 'loopback';
  const str = String(val).trim();
  if (str === 'true') return true;
  if (str === 'false') return false;
  if (/^\d+$/.test(str)) return Number(str);
  return str;
}

function parseAllowedOrigins(val) {
  if (!val || typeof val !== 'string') return [];
  return val
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, '').toLowerCase())
    .filter(Boolean);
}

function createConfig() {
  const DB_PATH = resolveFromRoot(process.env.DB_PATH, 'server/data/exam_portal.db');
  const DATA_DIR = path.dirname(DB_PATH);
  const STORAGE_DIR = resolveFromRoot(process.env.STORAGE_DIR, 'server/storage');
  const QUESTION_MEDIA_DIR = path.join(STORAGE_DIR, 'question_media');
  const SUBMISSIONS_DIR = path.join(STORAGE_DIR, 'submissions');
  const TMP_IMPORTS_DIR = path.join(STORAGE_DIR, 'tmp_imports');
  const CLIENT_DIST_DIR = path.resolve(ROOT_DIR, 'client/dist');

  ensureDir(DATA_DIR);
  ensureDir(STORAGE_DIR);
  ensureDir(QUESTION_MEDIA_DIR);
  ensureDir(SUBMISSIONS_DIR);
  ensureDir(TMP_IMPORTS_DIR);

  const jwtSecret = loadJwtSecret(DATA_DIR);

  return {
    ROOT_DIR,
    PORT: Number(process.env.PORT) || 3000,
    HOST: process.env.HOST || '0.0.0.0',
    ADMIN_USERNAME: (process.env.ADMIN_USERNAME || 'admin').trim(),
    ADMIN_PASSWORD: process.env.ADMIN_PASSWORD || 'Admin@2026',
    JWT_SECRET: jwtSecret,
    ADMIN_JWT_SECRET: deriveRoleSecret(jwtSecret, 'admin'),
    STUDENT_JWT_SECRET: deriveRoleSecret(jwtSecret, 'student'),
    JWT_ISSUER: 'lab-exam-portal',
    COOKIE_SECURE: String(process.env.COOKIE_SECURE || 'false').toLowerCase() === 'true',
    TRUST_PROXY: parseTrustProxy(process.env.TRUST_PROXY),
    ALLOWED_ORIGINS: parseAllowedOrigins(process.env.ALLOWED_ORIGINS),
    ALLOW_MULTI_ACTIVE_BATCH_SELECT:
      String(process.env.ALLOW_MULTI_ACTIVE_BATCH_SELECT || 'false').toLowerCase() === 'true',
    MAX_OPEN_SESSIONS_PER_IP: Math.max(1, Number(process.env.MAX_OPEN_SESSIONS_PER_IP) || 3),
    MIN_FREE_DISK_MB: Math.max(32, Number(process.env.MIN_FREE_DISK_MB) || 256),
    ADMIN_LOGIN_MAX_ATTEMPTS: Math.max(1, Number(process.env.ADMIN_LOGIN_MAX_ATTEMPTS) || 5),
    ADMIN_LOGIN_WINDOW_MS: Math.max(10_000, Number(process.env.ADMIN_LOGIN_WINDOW_MS) || 5 * 60 * 1000),
    STUDENT_LOGIN_MAX_PER_MIN: Math.max(5, Number(process.env.STUDENT_LOGIN_MAX_PER_MIN) || 30),
    DB_PATH,
    DATA_DIR,
    STORAGE_DIR,
    QUESTION_MEDIA_DIR,
    SUBMISSIONS_DIR,
    TMP_IMPORTS_DIR,
    CLIENT_DIST_DIR,
    DEFAULT_COLLEGE_NAME:
      process.env.DEFAULT_COLLEGE_NAME || 'Institute of Engineering & Technology',
    DEFAULT_DEPARTMENT_NAME:
      process.env.DEFAULT_DEPARTMENT_NAME || 'Department of Computer Science & Engineering',
    DEFAULT_REG_PREFIX: (process.env.DEFAULT_REG_PREFIX || '2609').trim().toUpperCase(),
    DEFAULT_MAX_UPLOAD_MB: Math.max(1, Number(process.env.DEFAULT_MAX_UPLOAD_MB) || 250),
    MAX_FILES_PER_STUDENT: 5,
    MAX_ROSTER_UPLOAD_MB: 10,
    MAX_TEXT_PREVIEW_BYTES: 1024 * 1024, // 1 MB safe preview cap
  };
}

module.exports = { createConfig, ensureDir };
