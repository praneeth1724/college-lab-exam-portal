/**
 * Optional standalone script to seed realistic sample students, questions, and batches
 * for UI demonstrations or examiner walkthroughs.
 *
 * NEVER runs automatically on `npm start`. Invoke manually with: `npm run seed:demo`
 */
const fs = require('fs');
const path = require('path');
const { createConfig, ensureDir } = require('./config');
const { initDatabase } = require('./db');

const config = createConfig();
const db = initDatabase(config);

const now = new Date();
const pad = (n) => String(n).padStart(2, '0');
const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

const nowIso = now.toISOString();

// 1. Sample Roster Students
const sampleStudents = [
  ['2609001', 'R01', 'Aarav Sharma', 'A'],
  ['2609002', 'R02', 'Diya Patel', 'A'],
  ['2609003', 'R03', 'Rohan Nair', 'A'],
  ['2609004', 'R04', 'Ananya Iyer', 'A'],
  ['2609005', 'R05', 'Vikram Reddy', 'A'],
  ['2609061', 'R61', 'Meera Joshi', 'B'],
  ['2609062', 'R62', 'Kabir Verma', 'B'],
  ['2609063', 'R63', 'Sneha Kulkarni', 'B'],
];

const upsertStudent = db.prepare(`
  INSERT INTO students (reg_number, roll_no, full_name, section, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?)
  ON CONFLICT(reg_number) DO UPDATE SET
    roll_no = excluded.roll_no,
    full_name = excluded.full_name,
    section = excluded.section,
    updated_at = excluded.updated_at
`);

for (const [reg, roll, name, sec] of sampleStudents) {
  upsertStudent.run(reg, roll, name, sec, nowIso, nowIso);
}

// 2. Sample Questions (only insert if table is empty)
const existingQ = db.prepare('SELECT COUNT(*) AS cnt FROM questions').get().cnt;
let q1Id;
let q2Id;

if (existingQ === 0) {
  const insQ = db.prepare(`
    INSERT INTO questions (title, body_text, category_tag, is_active, created_at)
    VALUES (?, ?, ?, 1, ?)
  `);

  q1Id = insQ.run(
    'Implement Balanced Binary Search Tree Traversals',
    `Write a complete program in Python or C++ to construct a Binary Search Tree from a list of integer keys and display:

1. Inorder traversal (sorted order)
2. Preorder traversal
3. Postorder traversal
4. Total height of the tree

Sample Input:
\`\`\`text
50 30 70 20 40 60 80
\`\`\`

Sample Expected Output:
\`\`\`text
Inorder:   20 30 40 50 60 70 80
Preorder:  50 30 20 40 70 60 80
Postorder: 20 40 30 60 80 70 50
Height:    3
\`\`\`

Upload your source code file (.py or .cpp) along with a screenshot of your terminal output (.png).`,
    'Batch-1',
    nowIso
  ).lastInsertRowid;

  q2Id = insQ.run(
    'SQL Normalization & Join Queries Lab Task',
    `Given a university library schema with tables \`Books\`, \`Members\`, and \`Loans\`:

1. Write SQL DDL statements enforcing primary and foreign keys.
2. Write a query listing the top 5 most borrowed books with total loan counts.
3. Write a query finding members who currently have overdue loans.

Submit your \`.sql\` script and a brief PDF/DOCX report explaining your indexing choices.`,
    'Batch-2',
    nowIso
  ).lastInsertRowid;

  insQ.run(
    'Dijkstra Shortest Path Algorithm',
    `Implement Dijkstra's shortest path algorithm for a weighted directed graph using an adjacency list and min-heap priority queue.

Include comments describing time complexity \`O((V + E) log V)\` and upload your tested program file.`,
    'ALL',
    nowIso
  );
} else {
  const firstTwo = db.prepare('SELECT id FROM questions ORDER BY id ASC LIMIT 2').all();
  q1Id = firstTwo[0]?.id;
  q2Id = firstTwo[1]?.id;
}

// 3. Sample Batches (only insert if empty)
const existingB = db.prepare('SELECT COUNT(*) AS cnt FROM exam_batches').get().cnt;
if (existingB === 0) {
  const b1Start = new Date(now.getTime() - 2 * 60 * 60 * 1000).toISOString();
  const b1End = new Date(now.getTime() - 30 * 60 * 1000).toISOString();

  const b2Start = new Date(now.getTime() - 15 * 60 * 1000).toISOString();
  const b2End = new Date(now.getTime() + 75 * 60 * 1000).toISOString();

  const insBatch = db.prepare(`
    INSERT INTO exam_batches (
      exam_date, batch_name, exam_title, subject_code, reg_prefix,
      require_roster, section_filter, reg_range_start, reg_range_end,
      question_tag, start_time, end_time, max_upload_mb, allow_resubmit,
      status, created_at
    ) VALUES (?, ?, ?, ?, '2609', ?, ?, ?, ?, ?, ?, ?, 250, 1, ?, ?)
  `);

  const b1Id = insBatch.run(
    today,
    'Batch 1',
    'Data Structures Practical Examination',
    'CS301L',
    1,
    'A',
    '',
    '',
    'Batch-1',
    b1Start,
    b1End,
    'ended',
    nowIso
  ).lastInsertRowid;

  insBatch.run(
    today,
    'Batch 2',
    'Database Management & Algorithms Lab',
    'CS302L',
    1,
    '',
    '',
    '',
    'ALL',
    b2Start,
    b2End,
    'active',
    nowIso
  );

  // Add one sample ended submission for archive previewing
  const subDir = path.join(config.SUBMISSIONS_DIR, today, `batch_${b1Id}`);
  ensureDir(subDir);
  const storedName = '2609001_demo_bst.py';
  const sampleCode = `class Node:\n    def __init__(self, key):\n        self.key = key\n        self.left = None\n        self.right = None\n\ndef inorder(root):\n    if root:\n        inorder(root.left)\n        print(root.key, end=" ")\n        inorder(root.right)\n\nprint("Sample BST solution recorded.")\n`;
  fs.writeFileSync(path.join(subDir, storedName), sampleCode, 'utf8');

  db.prepare(`
    INSERT INTO student_sessions (batch_id, reg_number, bound_ip, assigned_question_id, login_at, last_seen_at, is_online)
    VALUES (?, '2609001', '192.168.10.21', ?, ?, ?, 0)
  `).run(b1Id, q1Id || null, b1Start, b1End);

  db.prepare(`
    INSERT INTO submissions (batch_id, reg_number, question_id, original_name, stored_name, mime_type, size_bytes, submitted_at)
    VALUES (?, '2609001', ?, 'bst_solution.py', ?, 'text/x-python', ?, ?)
  `).run(b1Id, q1Id || null, `${today}/batch_${b1Id}/${storedName}`, Buffer.byteLength(sampleCode), b1End);
}

console.log('Demo seed complete for date:', today);
db.close();
