const XLSX = require('xlsx');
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

function normalizeHeader(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, ' ');
}

function detectColumnMap(headers) {
  const map = {};
  for (const h of headers) {
    const norm = normalizeHeader(h);
    for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
      if (!map[field] && aliases.includes(norm)) {
        map[field] = h;
      }
    }
  }
  return map;
}

/**
 * Parse an uploaded .xlsx, .xls, or .csv roster file and upsert valid rows into SQLite.
 */
function parseAndImportRoster(db, filePath, regPrefix) {
  const workbook = XLSX.readFile(filePath, { raw: false, defval: '' });
  const sheetName = workbook.SheetNames[0];
  if (!sheetName) {
    throw new Error('The uploaded spreadsheet contains no worksheets.');
  }

  const sheet = workbook.Sheets[sheetName];
  const rows = XLSX.utils.sheet_to_json(sheet, { defval: '', raw: false });
  if (!rows || rows.length === 0) {
    return {
      totalRows: 0,
      added: 0,
      updated: 0,
      skipped: [],
      mappedColumns: {},
    };
  }

  const headers = Object.keys(rows[0]);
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

  let added = 0;
  let updated = 0;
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
    rows.forEach((rawRow, idx) => {
      const excelRowNum = idx + 2; // Row 1 is header
      const regRaw = String(rawRow[colMap.reg_number] ?? '').trim();
      const nameRaw = String(rawRow[colMap.full_name] ?? '').trim();
      const rollRaw = colMap.roll_no ? String(rawRow[colMap.roll_no] ?? '').trim() : '';
      const sectionRaw = colMap.section ? String(rawRow[colMap.section] ?? '').trim() : '';

      // Skip completely empty rows silently? Report clearly if partially populated.
      if (!regRaw && !nameRaw && !rollRaw && !sectionRaw) {
        return;
      }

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

  return {
    totalRows: rows.length,
    added,
    updated,
    skipped,
    mappedColumns: colMap,
  };
}

module.exports = { parseAndImportRoster, detectColumnMap };
