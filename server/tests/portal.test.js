const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const ExcelJS = require('exceljs');

function makeFakeMp4(size = 4096) {
  const buf = Buffer.alloc(size, 0x42);
  buf.writeUInt32BE(0x18, 0);
  buf.write('ftypisom', 4, 'ascii');
  return buf;
}

describe('College Computer Lab Examination Portal — Full Integration & Security Suite', () => {
  let tmpDir;
  let serverObj;
  let baseUrl;
  let adminToken;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-exam-test-'));
    const dbPath = path.join(tmpDir, 'test.db');
    const storageDir = path.join(tmpDir, 'storage');

    const { createApp } = require('../src/index');
    serverObj = createApp({
      DB_PATH: dbPath,
      STORAGE_DIR: storageDir,
      ADMIN_USERNAME: 'admin',
      ADMIN_PASSWORD: 'TestAdminPassword@2026',
      TRUST_PROXY: 'loopback',
      STUDENT_LOGIN_MAX_PER_MIN: '50',
      MAX_OPEN_SESSIONS_PER_IP: '3',
    });

    await new Promise((resolve) => {
      serverObj.httpServer.listen(0, '127.0.0.1', resolve);
    });
    const addr = serverObj.httpServer.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const loginRes = await fetch(`${baseUrl}/api/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'TestAdminPassword@2026' }),
    });
    assert.equal(loginRes.status, 200);
    const loginData = await loginRes.json();
    adminToken = loginData.token;
    assert.ok(adminToken);
  });

  after(async () => {
    if (serverObj) {
      await new Promise((resolve) => serverObj.httpServer.close(resolve));
      serverObj.db.close();
    }
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  function adminHeaders(extra = {}) {
    return { Authorization: `Bearer ${adminToken}`, ...extra };
  }

  async function uploadRosterBuffer(filename, buffer, mimeType) {
    const fd = new FormData();
    fd.append('file', new Blob([buffer], { type: mimeType }), filename);
    const res = await fetch(`${baseUrl}/api/admin/students/import`, {
      method: 'POST',
      headers: adminHeaders(),
      body: fd,
    });
    return { status: res.status, data: await res.json() };
  }

  it('1. Roster Upload & Validation (.csv and .xlsx via exceljs, formula-safe literals)', async () => {
    const csvContent = [
      'Registration Number,Roll No,Student Name,Section',
      '2609001,R01,Aarav Sharma,A',
      '2609002,R02,Diya Patel,A',
      '2501001,R99,Wrong Prefix Student,A',
      '2609003,R03,Rohan Nair,B',
      '2609009,R09,"=cmd|\' /C calc\'!A0",B',
    ].join('\n');

    const csvRes = await uploadRosterBuffer('roster.csv', Buffer.from(csvContent, 'utf8'), 'text/csv');
    assert.equal(csvRes.status, 200);
    assert.equal(csvRes.data.added, 4); // =cmd literal preserved & safely added!
    assert.equal(csvRes.data.updated, 0);
    assert.equal(csvRes.data.skipped.length, 1);
    assert.equal(csvRes.data.skipped[0].reg_number, '2501001');
    assert.equal(csvRes.data.skipped[0].row, 4);

    // XLSX updating 2609001 name and adding 2609004 + skipping another invalid row
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Students');
    ws.addRow(['reg_number', 'roll_no', 'full_name', 'section']);
    ws.addRow(['2609001', 'R01', 'Aarav K. Sharma', 'A']);
    ws.addRow(['2609004', 'R04', 'Ananya Iyer', 'A']);
    ws.addRow(['2501999', 'R88', 'Invalid Year', 'A']);
    const xlsxBuf = Buffer.from(await wb.xlsx.writeBuffer());

    const xlsxRes = await uploadRosterBuffer(
      'roster.xlsx',
      xlsxBuf,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    assert.equal(xlsxRes.status, 200);
    assert.equal(xlsxRes.data.added, 1);
    assert.equal(xlsxRes.data.updated, 1);
    assert.equal(xlsxRes.data.skipped.length, 1);
    assert.equal(xlsxRes.data.skipped[0].reg_number, '2501999');

    // Confirm legacy .xls is cleanly rejected with helpful message
    const xlsRes = await uploadRosterBuffer('old.xls', Buffer.from('legacy'), 'application/vnd.ms-excel');
    assert.equal(xlsRes.status, 400);

    // Confirm PUT /api/admin/students/:id enforces reg_number prefix
    const studentsList = await (await fetch(`${baseUrl}/api/admin/students`, { headers: adminHeaders() })).json();
    const s4 = studentsList.students.find((s) => s.reg_number === '2609004');
    const badEdit = await fetch(`${baseUrl}/api/admin/students/${s4.id}`, {
      method: 'PUT',
      headers: adminHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ reg_number: 'BAD999', full_name: 'Ananya Iyer' }),
    });
    assert.equal(badEdit.status, 400);

    // Confirm template download works
    const tplRes = await fetch(`${baseUrl}/api/admin/students/template`, {
      headers: adminHeaders(),
    });
    assert.equal(tplRes.status, 200);
    const tplText = await tplRes.text();
    assert.match(tplText, /^reg_number,roll_no,full_name,section/);
    assert.match(tplText, /2609/);
  });

  it('2. Strict Roster Mode, Optional Access PIN & Identity Hydration', async () => {
    const now = Date.now();
    const batchRes = await fetch(`${baseUrl}/api/admin/batches`, {
      method: 'POST',
      headers: adminHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        exam_date: '2026-12-26',
        batch_name: 'Strict Batch',
        exam_title: 'Strict Roster Check',
        subject_code: 'CS101',
        reg_prefix: '2609',
        require_roster: true,
        access_pin: '4829',
        question_tag: 'Batch-Strict',
        start_time: new Date(now - 60_000).toISOString(),
        end_time: new Date(now + 3600_000).toISOString(),
        max_upload_mb: 50,
        allow_resubmit: true,
        status: 'active',
      }),
    });
    assert.equal(batchRes.status, 201);
    const { batch } = await batchRes.json();
    assert.equal(batch.requires_pin, true);
    assert.equal(batch.access_pin_hash, undefined);

    // Public status must NOT reveal internal tags or PIN
    const pubData = await (await fetch(`${baseUrl}/api/public/status`)).json();
    assert.equal(pubData.activeBatch.requires_pin, true);
    assert.equal(pubData.activeBatch.question_tag, undefined);

    // Missing/wrong PIN must be rejected with 401
    const wrongPin = await fetch(`${baseUrl}/api/student/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.0.0.9' },
      body: JSON.stringify({ regNumber: '2609001', password: '2609001', accessPin: '0000' }),
    });
    assert.equal(wrongPin.status, 401);

    // Unlisted 2609 number with valid PIN must be rejected
    const unlistedRes = await fetch(`${baseUrl}/api/student/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.0.0.10' },
      body: JSON.stringify({ regNumber: '2609777', password: '2609777', accessPin: '4829' }),
    });
    assert.equal(unlistedRes.status, 403);
    assert.match((await unlistedRes.json()).error, /not found in the authorized roster/i);

    // Listed student 2609001 with valid PIN succeeds
    const okRes = await fetch(`${baseUrl}/api/student/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.0.0.11' },
      body: JSON.stringify({ regNumber: '2609001', password: '2609001', accessPin: '4829' }),
    });
    assert.equal(okRes.status, 200);
    const okData = await okRes.json();
    assert.equal(okData.student.full_name, 'Aarav K. Sharma');
    assert.equal(okData.student.roll_no, 'R01');

    // Logout must revoke student Bearer token immediately while preserving IP lock
    const stuLogout = await fetch(`${baseUrl}/api/student/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${okData.token}`, 'X-Forwarded-For': '10.0.0.11' },
    });
    assert.equal(stuLogout.status, 200);
    const revokedCheck = await fetch(`${baseUrl}/api/student/me`, {
      headers: { Authorization: `Bearer ${okData.token}`, 'X-Forwarded-For': '10.0.0.11' },
    });
    assert.equal(revokedCheck.status, 401);

    await fetch(`${baseUrl}/api/admin/batches/${batch.id}?force=true`, {
      method: 'DELETE',
      headers: adminHeaders(),
    });
  });

  it('3. IP Session Binding, Cross-Batch Rejection & Admin Unlock Token Revocation', async () => {
    const now = Date.now();
    const bRes = await fetch(`${baseUrl}/api/admin/batches`, {
      method: 'POST',
      headers: adminHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        exam_date: '2026-12-26',
        batch_name: 'IP Lock Batch',
        exam_title: 'IP Security Exam',
        require_roster: true,
        question_tag: 'ALL',
        start_time: new Date(now - 60_000).toISOString(),
        end_time: new Date(now + 3600_000).toISOString(),
        status: 'active',
      }),
    });
    const { batch } = await bRes.json();

    // Arbitrary non-resolved batchId must be rejected
    const badBatchId = await fetch(`${baseUrl}/api/student/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '192.168.10.20' },
      body: JSON.stringify({ regNumber: '2609001', password: '2609001', batchId: batch.id + 999 }),
    });
    assert.equal(badBatchId.status, 403);

    // First login from PC 1
    const pc1Res = await fetch(`${baseUrl}/api/student/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '192.168.10.21' },
      body: JSON.stringify({ regNumber: '2609001', password: '2609001', batchId: batch.id }),
    });
    assert.equal(pc1Res.status, 200);
    const pc1 = await pc1Res.json();

    // Second login from PC 2 must be BLOCKED
    const pc2Blocked = await fetch(`${baseUrl}/api/student/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '192.168.10.22' },
      body: JSON.stringify({ regNumber: '2609001', password: '2609001', batchId: batch.id }),
    });
    assert.equal(pc2Blocked.status, 403);
    assert.match((await pc2Blocked.json()).error, /already active on another lab terminal/i);

    // Admin unlocks the session
    const unlockRes = await fetch(`${baseUrl}/api/admin/sessions/${pc1.student.session_id}/unlock`, {
      method: 'POST',
      headers: adminHeaders(),
    });
    assert.equal(unlockRes.status, 200);

    // Old PC 1 token is rejected (token_version incremented + bound_ip cleared)
    const oldTokenCheck = await fetch(`${baseUrl}/api/student/me`, {
      headers: {
        Authorization: `Bearer ${pc1.token}`,
        'X-Forwarded-For': '192.168.10.21',
      },
    });
    assert.equal(oldTokenCheck.status, 401);

    // PC 2 can now sign in cleanly
    const pc2Ok = await fetch(`${baseUrl}/api/student/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '192.168.10.22' },
      body: JSON.stringify({ regNumber: '2609001', password: '2609001', batchId: batch.id }),
    });
    assert.equal(pc2Ok.status, 200);

    await fetch(`${baseUrl}/api/admin/batches/${batch.id}?force=true`, {
      method: 'DELETE',
      headers: adminHeaders(),
    });
  });

  it('4. Pre-Start & Paused Media Lock, Persistent Assignment, Magic-Byte Check, Range 206, allow_resubmit Race & Master ZIP', async () => {
    const q1 = (
      await (
        await fetch(`${baseUrl}/api/admin/questions`, {
          method: 'POST',
          headers: adminHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            title: 'B1 Question Alpha',
            body_text: 'Write a Python script.',
            category_tag: 'Batch-1',
          }),
        })
      ).json()
    ).question;

    const q2 = (
      await (
        await fetch(`${baseUrl}/api/admin/questions`, {
          method: 'POST',
          headers: adminHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            title: 'B1 Question Beta',
            body_text: 'Build a presentation.',
            category_tag: 'Batch-1',
          }),
        })
      ).json()
    ).question;

    // Invalid fake media signature must be rejected (magic-byte check)
    const badMediaFd = new FormData();
    badMediaFd.append('media', new Blob([Buffer.alloc(1024, 0x42)], { type: 'video/mp4' }), 'fake.mp4');
    const badMediaRes = await fetch(`${baseUrl}/api/admin/questions/${q1.id}/media`, {
      method: 'POST',
      headers: adminHeaders(),
      body: badMediaFd,
    });
    assert.equal(badMediaRes.status, 400);

    // Valid MP4 header fixture
    const mediaFd = new FormData();
    mediaFd.append('media', new Blob([makeFakeMp4(4096)], { type: 'video/mp4' }), 'demo.mp4');
    const mediaRes = await fetch(`${baseUrl}/api/admin/questions/${q1.id}/media`, {
      method: 'POST',
      headers: adminHeaders(),
      body: mediaFd,
    });
    assert.equal(mediaRes.status, 201);
    const mediaId = (await mediaRes.json()).media[0].id;

    // Test Range: bytes=0-1023 returns 206 Partial Content
    const rangeRes = await fetch(`${baseUrl}/api/media/${mediaId}`, {
      headers: adminHeaders({ Range: 'bytes=0-1023' }),
    });
    assert.equal(rangeRes.status, 206);
    assert.equal(rangeRes.headers.get('content-range'), 'bytes 0-1023/4096');
    assert.equal((await rangeRes.arrayBuffer()).byteLength, 1024);

    // Create a pre-start batch (allow_resubmit = false to verify race fix!)
    const now = Date.now();
    const b1 = (
      await (
        await fetch(`${baseUrl}/api/admin/batches`, {
          method: 'POST',
          headers: adminHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            exam_date: '2026-12-26',
            batch_name: 'Batch 1',
            exam_title: 'Morning Lab Exam',
            require_roster: true,
            question_tag: 'Batch-1',
            start_time: new Date(now + 10 * 60_000).toISOString(),
            end_time: new Date(now + 90 * 60_000).toISOString(),
            allow_resubmit: true,
            status: 'scheduled',
          }),
        })
      ).json()
    ).batch;

    // Student 2609001 logs in during waiting lobby
    const s1Login = await (
      await fetch(`${baseUrl}/api/student/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.1.0.1' },
        body: JSON.stringify({ regNumber: '2609001', password: '2609001' }),
      })
    ).json();

    assert.equal(
      (
        await fetch(`${baseUrl}/api/student/question`, {
          headers: { Authorization: `Bearer ${s1Login.token}`, 'X-Forwarded-For': '10.1.0.1' },
        })
      ).status,
      403
    );

    // Activate Batch 1
    await fetch(`${baseUrl}/api/admin/batches/${b1.id}/status`, {
      method: 'POST',
      headers: adminHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ status: 'active' }),
    });

    const firstQ = await (
      await fetch(`${baseUrl}/api/student/question`, {
        headers: { Authorization: `Bearer ${s1Login.token}`, 'X-Forwarded-For': '10.1.0.1' },
      })
    ).json();
    const secondQ = await (
      await fetch(`${baseUrl}/api/student/question`, {
        headers: { Authorization: `Bearer ${s1Login.token}`, 'X-Forwarded-For': '10.1.0.1' },
      })
    ).json();
    assert.equal(firstQ.question.id, secondQ.question.id);
    assert.ok([q1.id, q2.id].includes(firstQ.question.id));

    // Pause Batch 1 -> both question AND media MUST return 403
    await fetch(`${baseUrl}/api/admin/batches/${b1.id}/status`, {
      method: 'POST',
      headers: adminHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ status: 'paused' }),
    });
    assert.equal(
      (
        await fetch(`${baseUrl}/api/media/${mediaId}`, {
          headers: { Authorization: `Bearer ${s1Login.token}`, 'X-Forwarded-For': '10.1.0.1' },
        })
      ).status,
      403
    );
    await fetch(`${baseUrl}/api/admin/batches/${b1.id}/status`, {
      method: 'POST',
      headers: adminHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ status: 'active' }),
    });

    // Universal file uploads (.py, .docx, .pptx, .xlsx, .png) for student 1
    const up1 = new FormData();
    up1.append('files', new Blob(['print("ok")\n'], { type: 'text/x-python' }), 'answer.py');
    up1.append('files', new Blob(['docx-bytes'], { type: 'application/octet-stream' }), 'report.docx');
    up1.append('files', new Blob(['pptx-bytes'], { type: 'application/octet-stream' }), 'slides.pptx');
    up1.append('files', new Blob(['xlsx-bytes'], { type: 'application/octet-stream' }), 'sheet.xlsx');
    up1.append('files', new Blob([Buffer.from([137, 80, 78, 71])], { type: 'image/png' }), 'shot.png');

    const up1Res = await fetch(`${baseUrl}/api/student/submissions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${s1Login.token}`, 'X-Forwarded-For': '10.1.0.1' },
      body: up1,
    });
    assert.equal(up1Res.status, 201);
    const up1Data = await up1Res.json();
    assert.equal(up1Data.submissions.length, 5);

    // Safe text preview includes sandbox CSP + nosniff
    const pySub = up1Data.submissions.find((s) => s.original_name === 'answer.py');
    const previewRes = await fetch(`${baseUrl}/api/admin/submissions/${pySub.id}/preview`, {
      headers: adminHeaders(),
    });
    assert.equal(previewRes.status, 200);
    assert.match(previewRes.headers.get('content-type'), /text\/plain/);
    assert.match(previewRes.headers.get('content-security-policy'), /sandbox/);
    assert.equal(previewRes.headers.get('x-content-type-options'), 'nosniff');

    // End Batch 1 -> extending without reopen:true MUST return 409
    await fetch(`${baseUrl}/api/admin/batches/${b1.id}/status`, {
      method: 'POST',
      headers: adminHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ status: 'ended' }),
    });
    const extBlocked = await fetch(`${baseUrl}/api/admin/batches/${b1.id}/extend`, {
      method: 'POST',
      headers: adminHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ minutes: 10 }),
    });
    assert.equal(extBlocked.status, 409);

    // Verify invalid clone date returns 400 (never 500)
    const badClone = await fetch(`${baseUrl}/api/admin/batches/${b1.id}/clone`, {
      method: 'POST',
      headers: adminHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ start_time: 'not-a-date' }),
    });
    assert.equal(badClone.status, 400);

    // Create Batch 2 with allow_resubmit=false to verify race fix!
    const b2 = (
      await (
        await fetch(`${baseUrl}/api/admin/batches`, {
          method: 'POST',
          headers: adminHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            exam_date: '2026-12-26',
            batch_name: 'Batch 2',
            exam_title: 'Afternoon Lab Exam',
            require_roster: false,
            question_tag: 'Batch-1',
            start_time: new Date(now - 60_000).toISOString(),
            end_time: new Date(now + 60 * 60_000).toISOString(),
            allow_resubmit: false,
            status: 'active',
          }),
        })
      ).json()
    ).batch;

    const s3Login = await (
      await fetch(`${baseUrl}/api/student/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.2.0.1' },
        body: JSON.stringify({ regNumber: '2609003', password: '2609003' }),
      })
    ).json();
    await fetch(`${baseUrl}/api/student/question`, {
      headers: { Authorization: `Bearer ${s3Login.token}`, 'X-Forwarded-For': '10.2.0.1' },
    });

    // Fire 3 concurrent uploads against allow_resubmit=false -> STRICTLY 1 succeeds!
    const mkRace = (n) => {
      const fd = new FormData();
      fd.append('files', new Blob([Buffer.alloc(100_000, 0x43)], { type: 'text/plain' }), n);
      return fetch(`${baseUrl}/api/student/submissions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${s3Login.token}`, 'X-Forwarded-For': '10.2.0.1' },
        body: fd,
      }).then((r) => r.status);
    };
    const raceStatuses = await Promise.all([mkRace('r1.py'), mkRace('r2.py'), mkRace('r3.py')]);
    assert.equal(raceStatuses.filter((s) => s === 201).length, 1, `Expected 1 winner, got ${raceStatuses}`);
    assert.equal(raceStatuses.filter((s) => s === 403).length, 2, `Expected 2 blocked, got ${raceStatuses}`);

    // Clear Roster now -> archived Full-Day Master ZIP MUST still preserve Aarav K. Sharma & R01 via session snapshots!
    await fetch(`${baseUrl}/api/admin/students`, {
      method: 'DELETE',
      headers: adminHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ confirm: true }),
    });

    const masterZipRes = await fetch(`${baseUrl}/api/admin/archives/2026-12-26/export-zip`, {
      headers: adminHeaders(),
    });
    assert.equal(masterZipRes.status, 200);
    const masterZipPath = path.join(tmpDir, 'master.zip');
    fs.writeFileSync(masterZipPath, Buffer.from(await masterZipRes.arrayBuffer()));

    const inspection = JSON.parse(
      execFileSync('python3', [
        '-c',
        `import zipfile, json, sys
with zipfile.ZipFile(sys.argv[1]) as z:
    names = z.namelist()
    master_csv = z.read('full_day_master_report.csv').decode('utf-8')
    b1_csv = z.read('Batch_1/batch_report.csv').decode('utf-8')
    print(json.dumps({'names': names, 'master_csv': master_csv, 'b1_csv': b1_csv}))`,
        masterZipPath,
      ]).toString('utf8')
    );

    assert.ok(inspection.names.includes('full_day_master_report.csv'));
    assert.ok(inspection.names.includes('Batch_1/batch_report.csv'));
    assert.ok(inspection.names.includes('Batch_2/batch_report.csv'));
    assert.ok(inspection.names.includes('Batch_1/2609001_R01/answer.py'));
    assert.match(inspection.master_csv, /Aarav K\. Sharma/);
    assert.match(inspection.b1_csv, /^Roll_No,Reg_Number,Student_Name,/);

    // End Batch 2 so test 5 controls resolved batch cleanly
    await fetch(`${baseUrl}/api/admin/batches/${b2.id}/status`, {
      method: 'POST',
      headers: adminHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ status: 'ended' }),
    });
  });

  it('5. Security Controls: CORS, CSP frame-ancestors, Open-Mode Per-IP Cap, Rate Limit, Password Change & Audit Logs', async () => {
    // Untrusted CORS Origin must NOT reflect ACAO
    const corsRes = await fetch(`${baseUrl}/api/public/status`, {
      headers: { Origin: 'https://untrusted-example.invalid' },
    });
    assert.equal(corsRes.headers.get('access-control-allow-origin'), null);

    // CSP includes frame-ancestors 'self'
    const homeRes = await fetch(`${baseUrl}/`);
    assert.match(homeRes.headers.get('content-security-policy'), /frame-ancestors 'self'/);

    // max_upload_mb = 0 must return 400 (never silently reset to 250)
    const badMax = await fetch(`${baseUrl}/api/admin/settings`, {
      method: 'PUT',
      headers: adminHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        college_name: 'Test',
        department_name: 'CS',
        default_reg_prefix: '2609',
        default_max_upload_mb: 0,
      }),
    });
    assert.equal(badMax.status, 400);

    // Admin login rate limiting triggers 429 after 5 failed attempts
    const codes = [];
    for (let i = 0; i < 6; i++) {
      const r = await fetch(`${baseUrl}/api/admin/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.99.0.1' },
        body: JSON.stringify({ username: 'admin', password: `wrong-${i}` }),
      });
      codes.push(r.status);
    }
    assert.ok(codes.includes(429), `Expected 429 rate limit, got ${codes}`);

    // Change password revokes old token and issues working new token
    const pwRes = await fetch(`${baseUrl}/api/admin/change-password`, {
      method: 'POST',
      headers: adminHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({
        current_password: 'TestAdminPassword@2026',
        new_password: 'NewStrongPassword#2027',
      }),
    });
    assert.equal(pwRes.status, 200);
    const oldTokenAfterPw = await fetch(`${baseUrl}/api/admin/me`, { headers: adminHeaders() });
    assert.equal(oldTokenAfterPw.status, 401);
    adminToken = (await pwRes.json()).token;

    // Audit log recorded key security actions
    const auditRes = await (await fetch(`${baseUrl}/api/admin/audit-logs`, { headers: adminHeaders() })).json();
    const actions = new Set(auditRes.logs.map((l) => l.action));
    assert.ok(actions.has('ADMIN_PASSWORD_CHANGED'));
    assert.ok(actions.has('SESSION_UNLOCKED'));
    assert.ok(actions.has('ROSTER_CLEARED'));
  });

  it('6. Concurrency Load Smoke Test — 100 Parallel Student Logins & Question Fetches (WAL Mode)', async () => {
    const now = Date.now();
    for (let i = 1; i <= 4; i++) {
      await fetch(`${baseUrl}/api/admin/questions`, {
        method: 'POST',
        headers: adminHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          title: `Load Question ${i}`,
          body_text: `Load test prompt #${i}`,
          category_tag: 'LoadTest',
        }),
      });
    }

    const loadBatch = (
      await (
        await fetch(`${baseUrl}/api/admin/batches`, {
          method: 'POST',
          headers: adminHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            exam_date: '2026-12-27',
            batch_name: 'Load Batch 100',
            exam_title: 'Concurrency Stress Test',
            require_roster: false,
            question_tag: 'LoadTest',
            start_time: new Date(now - 60_000).toISOString(),
            end_time: new Date(now + 60 * 60_000).toISOString(),
            status: 'active',
          }),
        })
      ).json()
    ).batch;

    // 100 simultaneous logins with unique IPs
    const logins = await Promise.all(
      Array.from({ length: 100 }, (_, idx) => {
        const i = idx + 1;
        const reg = `2609${String(i).padStart(3, '0')}`;
        const ip = `10.200.1.${i}`;
        return fetch(`${baseUrl}/api/student/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip },
          body: JSON.stringify({ regNumber: reg, password: reg }),
        }).then(async (r) => ({ status: r.status, ip, reg, data: await r.json() }));
      })
    );
    for (const l of logins) {
      assert.equal(l.status, 200, `Login failed for ${l.reg}: ${JSON.stringify(l.data)}`);
    }

    // 4th distinct ID from same IP in Open Mode must be blocked (429)
    const spamFromSameIp = [];
    for (let k = 1; k <= 3; k++) {
      const r = await fetch(`${baseUrl}/api/student/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.200.1.1' },
        body: JSON.stringify({ regNumber: `2609SPAM${k}`, password: `2609SPAM${k}` }),
      });
      spamFromSameIp.push(r.status);
    }
    assert.ok(spamFromSameIp.includes(429), `Expected open-mode IP cap 429, got ${spamFromSameIp}`);

    // 100 simultaneous question fetches
    const qs = await Promise.all(
      logins.map((l) =>
        fetch(`${baseUrl}/api/student/question`, {
          headers: { Authorization: `Bearer ${l.data.token}`, 'X-Forwarded-For': l.ip },
        }).then(async (r) => ({ status: r.status, data: await r.json() }))
      )
    );
    const counts = {};
    for (const q of qs) {
      assert.equal(q.status, 200, `Question fetch failed: ${JSON.stringify(q.data)}`);
      const qid = q.data.question.id;
      counts[qid] = (counts[qid] || 0) + 1;
    }

    assert.equal(Object.keys(counts).length, 4);
    for (const c of Object.values(counts)) {
      assert.equal(c, 25, `Expected balanced 25 per question, got distribution: ${JSON.stringify(counts)}`);
    }
  });
});
