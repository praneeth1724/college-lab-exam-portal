const path = require('path');
const fs = require('fs');

const TEXT_EXTENSIONS = new Set([
  '.py', '.c', '.cpp', '.cc', '.cxx', '.h', '.hpp', '.java', '.js', '.jsx',
  '.mjs', '.cjs', '.ts', '.tsx', '.html', '.htm', '.css', '.scss', '.txt',
  '.csv', '.tsv', '.json', '.xml', '.sql', '.md', '.sh', '.bash', '.bat',
  '.ps1', '.log', '.ini', '.cfg', '.conf', '.yaml', '.yml', '.r', '.go',
  '.rs', '.php', '.rb', '.kt', '.swift', '.pl', '.ipynb',
]);

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp']);
const VIDEO_EXTENSIONS = new Set(['.mp4', '.webm', '.mov', '.ogg', '.m4v']);
const PDF_EXTENSIONS = new Set(['.pdf']);

const MIME_BY_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.ogg': 'video/ogg',
  '.m4v': 'video/mp4',
  '.pdf': 'application/pdf',
};

function sanitizeExtension(filename) {
  if (!filename || typeof filename !== 'string') return '';
  const base = path.basename(filename);
  const ext = path.extname(base).toLowerCase();
  const cleaned = ext.replace(/[^a-z0-9.]/g, '');
  if (!cleaned.startsWith('.') || cleaned === '.' || cleaned.length > 15) {
    return '';
  }
  return cleaned;
}

function sanitizeOriginalFilename(filename, fallback = 'file') {
  if (!filename || typeof filename !== 'string') return fallback;
  const base = path.basename(filename).replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, '_').trim();
  if (!base || base === '.' || base === '..') return fallback;
  return base.slice(0, 180);
}

function sanitizeFolderName(str, fallback = 'item') {
  if (!str || typeof str !== 'string') return fallback;
  const cleaned = str
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/\.{2,}/g, '.');
  return (cleaned || fallback).slice(0, 80);
}

function resolveSafePath(baseDir, ...segments) {
  const root = path.resolve(baseDir);
  const target = path.resolve(root, ...segments);
  if (target === root || target.startsWith(root + path.sep)) {
    return target;
  }
  throw new Error('Unsafe file path rejected');
}

function safeUnlink(filePath) {
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch {
    // Ignore cleanup errors
  }
}

function getPreviewKind(filename) {
  const ext = sanitizeExtension(filename);
  if (IMAGE_EXTENSIONS.has(ext)) return 'image';
  if (VIDEO_EXTENSIONS.has(ext)) return 'video';
  if (PDF_EXTENSIONS.has(ext)) return 'pdf';
  if (TEXT_EXTENSIONS.has(ext)) return 'text';
  return 'binary';
}

function inferInlineMime(filename, fallbackMime) {
  const ext = sanitizeExtension(filename);
  return MIME_BY_EXT[ext] || fallbackMime || 'application/octet-stream';
}

function csvEscape(value) {
  const str = value === null || value === undefined ? '' : String(value);
  // Mitigate spreadsheet formula injection for untrusted strings
  const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\r\n]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}

/**
 * Stream a file with full HTTP 206 Partial Content Range support (for LAN video seeking).
 */
function streamWithRange(req, res, filePath, mimeType, originalName, options = {}) {
  const { disposition = 'inline', forceNoSniff = true } = options;

  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    return res.status(404).json({ error: 'File not found on server storage' });
  }

  const total = stat.size;
  if (forceNoSniff) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
  }
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Type', mimeType || 'application/octet-stream');

  if (originalName) {
    const safeName = sanitizeOriginalFilename(originalName);
    const encoded = encodeURIComponent(safeName);
    res.setHeader(
      'Content-Disposition',
      `${disposition}; filename="${safeName.replace(/"/g, '')}"; filename*=UTF-8''${encoded}`
    );
  }

  const rangeHeader = req.headers.range;
  if (!rangeHeader) {
    res.status(200);
    res.setHeader('Content-Length', total);
    const stream = fs.createReadStream(filePath);
    req.on('close', () => stream.destroy());
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
      else res.end();
    });
    return stream.pipe(res);
  }

  const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
  if (!match) {
    res.setHeader('Content-Range', `bytes */${total}`);
    return res.status(416).end();
  }

  let start;
  let end;
  if (match[1] === '' && match[2] === '') {
    res.setHeader('Content-Range', `bytes */${total}`);
    return res.status(416).end();
  } else if (match[1] === '') {
    // Suffix byte-range-spec: bytes=-N
    const suffixLength = parseInt(match[2], 10);
    if (isNaN(suffixLength) || suffixLength <= 0 || total === 0) {
      res.setHeader('Content-Range', `bytes */${total}`);
      return res.status(416).end();
    }
    start = Math.max(total - suffixLength, 0);
    end = total - 1;
  } else {
    start = parseInt(match[1], 10);
    end = match[2] ? parseInt(match[2], 10) : total - 1;
  }

  if (isNaN(start) || isNaN(end) || start < 0 || start >= total || start > end) {
    res.setHeader('Content-Range', `bytes */${total}`);
    return res.status(416).end();
  }

  end = Math.min(end, total - 1);
  const chunkSize = end - start + 1;

  res.status(206);
  res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
  res.setHeader('Content-Length', chunkSize);

  const stream = fs.createReadStream(filePath, { start, end });
  req.on('close', () => stream.destroy());
  stream.on('error', () => {
    if (!res.headersSent) res.status(500).end();
    else res.end();
  });
  return stream.pipe(res);
}

function readTextPreview(filePath, maxBytes) {
  const stat = fs.statSync(filePath);
  const toRead = Math.min(stat.size, maxBytes);
  const buffer = Buffer.alloc(toRead);
  const fd = fs.openSync(filePath, 'r');
  try {
    const bytesRead = fs.readSync(fd, buffer, 0, toRead, 0);
    return {
      text: buffer.subarray(0, bytesRead).toString('utf8'),
      truncated: stat.size > maxBytes,
      totalBytes: stat.size,
      previewBytes: bytesRead,
    };
  } finally {
    fs.closeSync(fd);
  }
}

module.exports = {
  TEXT_EXTENSIONS,
  IMAGE_EXTENSIONS,
  VIDEO_EXTENSIONS,
  PDF_EXTENSIONS,
  sanitizeExtension,
  sanitizeOriginalFilename,
  sanitizeFolderName,
  resolveSafePath,
  safeUnlink,
  getPreviewKind,
  inferInlineMime,
  csvEscape,
  streamWithRange,
  readTextPreview,
};
