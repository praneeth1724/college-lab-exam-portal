const fs = require('fs');
const path = require('path');
const ExcelJS = require('exceljs');
const { buildRegPrefixRegex, normalizeRegNumber } = require('./batchLogic');

const HEADER_ALIASES = {
  reg_number: [
    'reg_number', 'reg number', 'reg no', 'reg_no', 'regno',
    'registration number', 'registration_number', 'registration no',
    'register number', 'register_no', 'reg. no', 'reg.no', 'student id', 'usn',
  ],
  roll_no: [
    'roll_no', 'roll no', 'rollno', 'roll number', 'roll_number',
    'roll. no', 'roll.no', 'roll', 'rno',
  ],
  full_name: [
    'full_name', 'full name', 'fullname', 'student name', 'student_name',
    'name', 'candidate name',
  ],
  section: [
    'section', 'batch', 'group', 'class', 'div', 'division', 'sec',
  ],
};

const MAX_ROSTER_ROWS = 10_000;

function normalizeHeader(raw) {
  return String(raw || '')
    .replace(/^\uFEFF/, '')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, ' ');
}

function detectColumnMap(headers) {
  const map = {};
  headers.forEach((h, idx) => {
    const norm = normalizeHeader(h);
    for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
      if (map[field] === undefined && aliases.includes(norm)) {
        map[field] = { header: h, index: idx };
      }
    }
  });
  return map;
}

/**
 * Pure RFC-4180 CSV parser keeping cells as literal strings (never executes/drops leading '=' formulas).
 */
function parseCsvText(csvText) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  const text = csvText.replace(/^\uFEFF/, '');

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      if (rows.length > MAX_ROSTER_ROWS + 1) {
        throw new Error(`Roster file exceeds the maximum limit of ${MAX_ROSTER_ROWS} rows.`);
      }
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      if (rows.length > MAX_ROSTER_ROWS + 1) {
        throw new Error(`Roster file exceeds the maximum limit of ${MAX_ROSTER_ROWS} rows.`);
      }
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function cellToString(val) {
  if (val === null || val === undefined) return '';
  if (typeof val === 'object') {
    if (val.text !== undefined) return String(val.text);
    if (Array.isArray(val.richText)) return val.richText.map((r) => r.text || '').join('');
    if (val.result !== undefined && val.result !== null) return String(val.result);
    if (val.formula !== undefined) return String(val.formula);
    return '';
  }
  return String(val);
}

async function readSpreadsheetRows(filePath, originalExt) {
  const ext = originalExt || path.extname(filePath).toLowerCase();
  if (ext === '.csv') {
    const content = fs.readFileSync(filePath, 'utf8');
    return parseCsvText(content);
  }

  if (ext === '.xlsx') {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(filePath);
    const sheet = workbook.worksheets[0];
    if (!sheet) {
      throw new Error('The uploaded workbook contains no worksheets.');
    }
    if (sheet.rowCount > MAX_ROSTER_ROWS + 1) {
      throw new Error(`Roster file exceeds the maximum limit of ${MAX_ROSTER_ROWS} rows.`);
    }
    const rows = [];
    sheet.eachRow({ includeEmpty: true }, (row, rowNumber) => {
      if (rowNumber > MAX_ROSTER_ROWS + 1) return;
      const arr = [];
      const maxCol = Math.max(row.cellCount, 1);
      for (let c = 1; c <= maxCol; c += 1) {
        arr.push(cellToString(row.getCell(c).value));
      }
      rows.push(arr);
    });
    return rows;
  }

  throw new Error('Only .xlsx and .csv roster files are supported.');
}

/**
 * Parse an uploaded .xlsx or .csv roster file using exceljs / RFC-4180 CSV parser
 * and upsert valid rows into SQLite inside an atomic IMMEDIATE transaction.
 */
async function parseAndImportRoster(db, filePath, regPrefix, originalExt = '') {
  const allRows = await readSpreadsheetRows(filePath, originalExt);
  // Find first non-empty row as header
  let headerRowIdx = -1;
  for (let i = 0; i < allRows.length; i += 1) {
    if (allRows[i].some((c) => String(c ?? '').trim() !== '')) {
      headerRowIdx = i;
      break;
    }
  }

  if (headerRowIdx === -1) {
    return {
      totalRows: 0,
      added: 0,
      updated: 0,
      skipped: [],
      mappedColumns: {},
    };
  }

  const headers = allRows[headerRowIdx].map((h) => String(h ?? '').trim());
  const colMap = detectColumnMap(headers);

  if (!colMap.reg_number) {
    throw new Error(
      'Could not find a Registration Number column. Expected headers such as "reg_number", "Reg No", or "Registration Number".'
    );
  }
  if (!colMap.full_name) {
    throw new Error(
      'Could not find a Student Name column. Expected headers such as "full_name", "Student Name", or "Name".'
    );
  }

  const regex = buildRegPrefixRegex(regPrefix);
  const cleanPrefix = String(regPrefix || '2609').trim().toUpperCase();

  const dataRows = allRows.slice(headerRowIdx + 1);
  let added = 0;
  let updated = 0;
  let totalNonEmpty = 0;
  const skipped = [];

  const selectStmt = db.prepare('SELECT id FROM students WHERE reg_number = ?');
  const insertStmt = db.prepare(
    `INSERT INTO students (reg_number, roll_no, full_name, section, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  );
  const updateStmt = db.prepare(
    `UPDATE students
     SET roll_no = ?, full_name = ?, section = ?, updated_at = ?
     WHERE reg_number = ?`
  );

  const importTx = db.transaction(() => {
    const now = new Date().toISOString();
    dataRows.forEach((rawRow, idx) => {
      const excelRowNum = headerRowIdx + idx + 2;
      const regRaw = String(rawRow[colMap.reg_number.index] ?? '').trim();
      const nameRaw = String(rawRow[colMap.full_name.index] ?? '').trim();
      const rollRaw = colMap.roll_no ? String(rawRow[colMap.roll_no.index] ?? '').trim() : '';
      const sectionRaw = colMap.section ? String(rawRow[colMap.section.index] ?? '').trim() : '';

      if (!regRaw && !nameRaw && !rollRaw && !sectionRaw) {
        return;
      }
      totalNonEmpty += 1;

      const regNumber = normalizeRegNumber(regRaw);
      if (!regNumber) {
        skipped.push({
          row: excelRowNum,
          reg_number: regRaw || '(empty)',
          reason: 'Missing Registration Number',
        });
        return;
      }

      if (!regex.test(regNumber)) {
        skipped.push({
          row: excelRowNum,
          reg_number: regNumber,
          reason: `Must start with prefix "${cleanPrefix}" followed by 2–12 alphanumeric characters`,
        });
        return;
      }

      if (!nameRaw) {
        skipped.push({
          row: excelRowNum,
          reg_number: regNumber,
          reason: 'Missing Student Name',
        });
        return;
      }

      if (nameRaw.length > 150 || rollRaw.length > 40 || sectionRaw.length > 40) {
        skipped.push({
          row: excelRowNum,
          reg_number: regNumber,
          reason: 'Field exceeds maximum length (name <= 150, roll/section <= 40)',
        });
        return;
      }

      const existing = selectStmt.get(regNumber);
      if (existing) {
        updateStmt.run(rollRaw, nameRaw, sectionRaw, now, regNumber);
        updated += 1;
      } else {
        insertStmt.run(regNumber, rollRaw, nameRaw, sectionRaw, now, now);
        added += 1;
      }
    });
  });

  importTx.immediate();

  const mappedColumns = {};
  for (const [k, v] of Object.entries(colMap)) {
    mappedColumns[k] = v.header;
  }

  return {
    totalRows: totalNonEmpty,
    added,
    updated,
    skipped,
    mappedColumns,
  };
}

module.exports = { parseAndImportRoster, detectColumnMap, parseCsvText };
