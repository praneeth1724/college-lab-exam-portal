const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const XLSX = require('xlsx');

describe('College Computer Lab Examination Portal — Full Integration Suite', () => {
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
    });

    await new Promise((resolve) => {
      serverObj.httpServer.listen(0, '127.0.0.1', resolve);
    });
    const addr = serverObj.httpServer.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;

    // Log in as Admin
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

  it('1. Roster Upload & Validation (.csv and .xlsx upsert + invalid-prefix skip)', async () => {
    // CSV with valid rows + invalid prefix row
    const csvContent = [
      'Registration Number,Roll No,Student Name,Section',
      '2609001,R01,Aarav Sharma,A',
      '2609002,R02,Diya Patel,A',
      '2501001,R99,Wrong Prefix Student,A',
      '2609003,R03,Rohan Nair,B',
    ].join('\n');

    const csvRes = await uploadRosterBuffer('roster.csv', Buffer.from(csvContent, 'utf8'), 'text/csv');
    assert.equal(csvRes.status, 200);
    assert.equal(csvRes.data.added, 3);
    assert.equal(csvRes.data.updated, 0);
    assert.equal(csvRes.data.skipped.length, 1);
    assert.equal(csvRes.data.skipped[0].reg_number, '2501001');
    assert.equal(csvRes.data.skipped[0].row, 4);

    // XLSX updating 2609001 name and adding 2609004 + skipping another invalid row
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet([
      { reg_number: '2609001', roll_no: 'R01', full_name: 'Aarav K. Sharma', section: 'A' },
      { reg_number: '2609004', roll_no: 'R04', full_name: 'Ananya Iyer', section: 'A' },
      { reg_number: '2501999', roll_no: 'R88', full_name: 'Invalid Year', section: 'A' },
    ]);
    XLSX.utils.book_append_sheet(wb, ws, 'Students');
    const xlsxBuf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });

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

    // Confirm template download works
    const tplRes = await fetch(`${baseUrl}/api/admin/students/template`, {
      headers: adminHeaders(),
    });
    assert.equal(tplRes.status, 200);
    const tplText = await tplRes.text();
    assert.match(tplText, /^reg_number,roll_no,full_name,section/);
    assert.match(tplText, /2609/);
  });

  it('2. Strict Roster Mode Login & Identity Hydration', async () => {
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

    // Unlisted 2609 number must be rejected
    const unlistedRes = await fetch(`${baseUrl}/api/student/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.0.0.10' },
      body: JSON.stringify({ regNumber: '2609777', password: '2609777', batchId: batch.id }),
    });
    assert.equal(unlistedRes.status, 403);
    const unlistedData = await unlistedRes.json();
    assert.match(unlistedData.error, /not found in the authorized roster/i);

    // Listed student 2609001 must succeed with updated full_name and roll_no
    const okRes = await fetch(`${baseUrl}/api/student/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.0.0.11' },
      body: JSON.stringify({ regNumber: '2609001', password: '2609001', batchId: batch.id }),
    });
    assert.equal(okRes.status, 200);
    const okData = await okRes.json();
    assert.equal(okData.student.full_name, 'Aarav K. Sharma');
    assert.equal(okData.student.roll_no, 'R01');

    // Clean up test batch so later tests control active batch cleanly
    await fetch(`${baseUrl}/api/admin/batches/${batch.id}?force=true`, {
      method: 'DELETE',
      headers: adminHeaders(),
    });
  });

  it('3. IP Session Binding & Admin Unlock Flow', async () => {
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

    // First login from PC 1 (192.168.10.21)
    const pc1Res = await fetch(`${baseUrl}/api/student/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '192.168.10.21' },
      body: JSON.stringify({ regNumber: '2609001', password: '2609001', batchId: batch.id }),
    });
    assert.equal(pc1Res.status, 200);
    const pc1 = await pc1Res.json();

    // Second login from PC 2 (192.168.10.22) must be BLOCKED
    const pc2Blocked = await fetch(`${baseUrl}/api/student/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '192.168.10.22' },
      body: JSON.stringify({ regNumber: '2609001', password: '2609001', batchId: batch.id }),
    });
    assert.equal(pc2Blocked.status, 403);
    const blockedData = await pc2Blocked.json();
    assert.match(blockedData.error, /already active on another lab terminal/i);

    // Admin unlocks the session
    const unlockRes = await fetch(`${baseUrl}/api/admin/sessions/${pc1.student.session_id}/unlock`, {
      method: 'POST',
      headers: adminHeaders(),
    });
    assert.equal(unlockRes.status, 200);

    // Old PC 1 token is now rejected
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

  it('4. Pre-Start Lock, Persistent Random Question Assignment, Range Streaming & Universal Uploads', async () => {
    // Create 2 tagged questions for Batch-1 and 1 for Batch-2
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

    // Attach a 4 KB binary video fixture to q1 for HTTP 206 Range test
    const fakeVideo = Buffer.alloc(4096, 0x42);
    const mediaFd = new FormData();
    mediaFd.append('media', new Blob([fakeVideo], { type: 'video/mp4' }), 'demo.mp4');
    const mediaRes = await fetch(`${baseUrl}/api/admin/questions/${q1.id}/media`, {
      method: 'POST',
      headers: adminHeaders(),
      body: mediaFd,
    });
    assert.equal(mediaRes.status, 201);
    const mediaData = await mediaRes.json();
    const mediaId = mediaData.media[0].id;

    // Test Range: bytes=0-1023 returns 206 Partial Content
    const rangeRes = await fetch(`${baseUrl}/api/media/${mediaId}`, {
      headers: adminHeaders({ Range: 'bytes=0-1023' }),
    });
    assert.equal(rangeRes.status, 206);
    assert.equal(rangeRes.headers.get('content-range'), 'bytes 0-1023/4096');
    assert.equal(rangeRes.headers.get('accept-ranges'), 'bytes');
    const chunk = Buffer.from(await rangeRes.arrayBuffer());
    assert.equal(chunk.length, 1024);

    // Create a pre-start batch (starts in 10 minutes)
    const now = Date.now();
    const b1Res = await fetch(`${baseUrl}/api/admin/batches`, {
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
    });
    const b1 = (await b1Res.json()).batch;

    // Student 2609001 logs in during waiting lobby
    const s1Login = await (
      await fetch(`${baseUrl}/api/student/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.1.0.1' },
        body: JSON.stringify({ regNumber: '2609001', password: '2609001', batchId: b1.id }),
      })
    ).json();

    // Fetching question before start must return 403
    const preStartQ = await fetch(`${baseUrl}/api/student/question`, {
      headers: { Authorization: `Bearer ${s1Login.token}`, 'X-Forwarded-For': '10.1.0.1' },
    });
    assert.equal(preStartQ.status, 403);

    // Activate Batch 1
    await fetch(`${baseUrl}/api/admin/batches/${b1.id}/status`, {
      method: 'POST',
      headers: adminHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ status: 'active' }),
    });

    // Fetch question twice -> MUST return exact same question matching Batch-1 tag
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

    assert.equal(firstQ.question.category_tag, 'Batch-1');
    assert.equal(firstQ.question.id, secondQ.question.id);
    assert.ok([q1.id, q2.id].includes(firstQ.question.id));

    // Universal file format uploads (.py, .docx, .pptx, .xlsx, .png) for student 1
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

    // Safe read-only text preview for .py file
    const pySub = up1Data.submissions.find((s) => s.original_name === 'answer.py');
    const previewRes = await fetch(`${baseUrl}/api/admin/submissions/${pySub.id}/preview`, {
      headers: adminHeaders(),
    });
    assert.equal(previewRes.status, 200);
    assert.match(previewRes.headers.get('content-type'), /text\/plain/);
    assert.equal(previewRes.headers.get('x-content-type-options'), 'nosniff');
    assert.match(await previewRes.text(), /print\("ok"\)/);

    // Student 2 uploads .zip
    const s2Login = await (
      await fetch(`${baseUrl}/api/student/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.1.0.2' },
        body: JSON.stringify({ regNumber: '2609002', password: '2609002', batchId: b1.id }),
      })
    ).json();
    await fetch(`${baseUrl}/api/student/question`, {
      headers: { Authorization: `Bearer ${s2Login.token}`, 'X-Forwarded-For': '10.1.0.2' },
    });
    const up2 = new FormData();
    up2.append('files', new Blob([Buffer.from('PK\x03\x04')], { type: 'application/zip' }), 'project.zip');
    const up2Res = await fetch(`${baseUrl}/api/student/submissions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${s2Login.token}`, 'X-Forwarded-For': '10.1.0.2' },
      body: up2,
    });
    assert.equal(up2Res.status, 201);

    // Verify stored on disk under storage/submissions/2026-12-26/batch_<id>/
    const diskDir = path.join(serverObj.config.SUBMISSIONS_DIR, '2026-12-26', `batch_${b1.id}`);
    assert.ok(fs.existsSync(diskDir));
    const diskFiles = fs.readdirSync(diskDir);
    assert.equal(diskFiles.length, 6);

    // End Batch 1 -> subsequent upload MUST fail with 403
    await fetch(`${baseUrl}/api/admin/batches/${b1.id}/status`, {
      method: 'POST',
      headers: adminHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ status: 'ended' }),
    });
    const lateUp = new FormData();
    lateUp.append('files', new Blob(['late'], { type: 'text/plain' }), 'late.txt');
    const lateRes = await fetch(`${baseUrl}/api/student/submissions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${s2Login.token}`, 'X-Forwarded-For': '10.1.0.2' },
      body: lateUp,
    });
    assert.equal(lateRes.status, 403);

    // 5. Multi-Batch Isolation & Full-Day Master ZIP Export
    const b2Res = await fetch(`${baseUrl}/api/admin/batches`, {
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
        status: 'active',
      }),
    });
    const b2 = (await b2Res.json()).batch;

    const s3Login = await (
      await fetch(`${baseUrl}/api/student/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '10.2.0.1' },
        body: JSON.stringify({ regNumber: '2609003', password: '2609003', batchId: b2.id }),
      })
    ).json();
    await fetch(`${baseUrl}/api/student/question`, {
      headers: { Authorization: `Bearer ${s3Login.token}`, 'X-Forwarded-For': '10.2.0.1' },
    });
    const up3 = new FormData();
    up3.append('files', new Blob(['batch2-code'], { type: 'text/plain' }), 'b2_answer.py');
    assert.equal(
      (
        await fetch(`${baseUrl}/api/student/submissions`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${s3Login.token}`, 'X-Forwarded-For': '10.2.0.1' },
          body: up3,
        })
      ).status,
      201
    );

    // Per-Batch 1 ZIP remains downloadable even after ending
    const b1ZipRes = await fetch(`${baseUrl}/api/admin/batches/${b1.id}/export-zip`, {
      headers: adminHeaders(),
    });
    assert.equal(b1ZipRes.status, 200);
    assert.ok((await b1ZipRes.arrayBuffer()).byteLength > 200);

    // Download Full-Day Master ZIP and verify contents via Python zipfile
    const masterZipRes = await fetch(`${baseUrl}/api/admin/archives/2026-12-26/export-zip`, {
      headers: adminHeaders(),
    });
    assert.equal(masterZipRes.status, 200);
    const masterZipPath = path.join(tmpDir, 'master.zip');
    fs.writeFileSync(masterZipPath, Buffer.from(await masterZipRes.arrayBuffer()));

    const inspectionRaw = execFileSync('python3', [
      '-c',
      `import zipfile, json, sys
with zipfile.ZipFile(sys.argv[1]) as z:
    names = z.namelist()
    master_csv = z.read('full_day_master_report.csv').decode('utf-8')
    b1_csv = z.read('Batch_1/batch_report.csv').decode('utf-8')
    print(json.dumps({'names': names, 'master_csv': master_csv, 'b1_csv': b1_csv}))`,
      masterZipPath,
    ]).toString('utf8');

    const inspection = JSON.parse(inspectionRaw);
    assert.ok(inspection.names.includes('full_day_master_report.csv'));
    assert.ok(inspection.names.includes('Batch_1/batch_report.csv'));
    assert.ok(inspection.names.includes('Batch_2/batch_report.csv'));
    assert.ok(inspection.names.includes('Batch_1/2609001_R01/answer.py'));
    assert.ok(inspection.names.includes('Batch_1/2609002_R02/project.zip'));
    assert.ok(inspection.names.includes('Batch_2/2609003_R03/b2_answer.py'));

    // Check CSV columns
    const masterHeader = inspection.master_csv.split(/\r?\n/)[0];
    assert.match(masterHeader, /^Batch_Name,Roll_No,Reg_Number,Student_Name,/);
    const b1Header = inspection.b1_csv.split(/\r?\n/)[0];
    assert.match(b1Header, /^Roll_No,Reg_Number,Student_Name,/);
    assert.match(inspection.master_csv, /Aarav K\. Sharma/);
    assert.match(inspection.b1_csv, /Absent/); // 2609003 & 2609004 didn't log into Batch 1
  });

  it('6. Concurrency Load Smoke Test — 100 Parallel Student Logins & Question Fetches (WAL Mode)', async () => {
    const now = Date.now();
    // Add 4 active questions tagged LoadTest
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
    const loginPromises = [];
    for (let i = 1; i <= 100; i++) {
      const reg = `2609${String(i).padStart(3, '0')}`;
      const ip = `10.200.1.${i}`;
      loginPromises.push(
        fetch(`${baseUrl}/api/student/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip },
          body: JSON.stringify({ regNumber: reg, password: reg, batchId: loadBatch.id }),
        }).then(async (r) => ({ status: r.status, ip, reg, data: await r.json() }))
      );
    }

    const logins = await Promise.all(loginPromises);
    for (const l of logins) {
      assert.equal(l.status, 200, `Login failed for ${l.reg}: ${JSON.stringify(l.data)}`);
    }

    // 100 simultaneous question fetches
    const qPromises = logins.map((l) =>
      fetch(`${baseUrl}/api/student/question`, {
        headers: { Authorization: `Bearer ${l.data.token}`, 'X-Forwarded-For': l.ip },
      }).then(async (r) => ({ status: r.status, data: await r.json() }))
    );

    const qs = await Promise.all(qPromises);
    const counts = {};
    for (const q of qs) {
      assert.equal(q.status, 200, `Question fetch failed: ${JSON.stringify(q.data)}`);
      const qid = q.data.question.id;
      counts[qid] = (counts[qid] || 0) + 1;
    }

    // Balanced least-assigned distribution across 4 questions -> 25 each!
    const dist = Object.values(counts);
    assert.equal(dist.length, 4);
    for (const c of dist) {
      assert.equal(c, 25, `Expected balanced 25 per question, got distribution: ${JSON.stringify(counts)}`);
    }
  });
});
