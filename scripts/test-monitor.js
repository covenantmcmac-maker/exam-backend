/**
 * Online users, live exams and stopping a student. Real app on the in-memory stub.
 *
 * Run: node scripts/test-monitor.js
 */
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const PORT = 5194;
let passed = 0;
let failed = 0;
const check = (name, cond, detail = '') => {
  if (cond) passed++;
  else failed++;
  console.log(`  ${cond ? '✓' : '✗'} ${name}${!cond && detail ? ` — ${detail}` : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(method, url, { token, body } = {}) {
  const res = await fetch(`http://127.0.0.1:${PORT}${url}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function main() {
  const server = spawn('node', [path.join(__dirname, 'run-with-stub.js')], {
    env: {
      ...process.env,
      PORT: String(PORT),
      JWT_SECRET: 'test-secret',
      MONGO_URI: 'stub',
      STUB_SEED_SCHOOL: 'true',
      STUB_ADMIN_EMAIL: 'admin@test.com',
      PAYSTACK_SECRET_KEY: '',
      REGISTRATION_FEE: '0',
      STUDENT_REGISTRATION_FEE: '0',
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  });

  try {
    for (let i = 0; i < 100; i++) {
      if (await api('GET', '/api/config').catch(() => null)) break;
      await sleep(100);
    }

    const admin = (await api('POST', '/api/auth/login', {
      body: { email: 'admin@test.com', password: 'secret123' },
    })).body.token;

    const register = async (n) => {
      const r = await api('POST', '/api/auth/register', {
        body: {
          name: `Student ${n}`, email: `s${n}@test.com`, password: 'secret123',
          matricNumber: `MAT${n}`, schoolId: '000000000000000000000001',
        },
      });
      if (r.body.token) return r.body.token;
      throw new Error(`register failed: ${JSON.stringify(r.body)}`);
    };
    const s1 = await register(1);
    const s2 = await register(2);

    const newQuestion = async (body) =>
      (await api('POST', '/api/questions', { token: admin, body: { subject: 'Bio', ...body } })).body;
    const idFrom = (b) => b?._id || b?.question?._id;
    const mcq = idFrom(await newQuestion({
      questionText: 'Pick A', questionType: 'multiple-choice',
      options: [{ text: 'A', isCorrect: true }, { text: 'B', isCorrect: false }],
    }));
    const essay = idFrom(await newQuestion({ questionText: 'Explain', questionType: 'essay', points: 10 }));

    const created = await api('POST', '/api/exams', {
      token: admin,
      body: {
        title: 'Mixed', subject: 'Bio', duration: 30,
        questions: [{ question: mcq, points: 2 }, { question: essay, points: 10 }],
        settings: { passingMarks: 50, showResults: true, allowReview: true },
      },
    });
    const examId = created.body._id || created.body.exam?._id;
    await api('PATCH', `/api/exams/${examId}/publish`, { token: admin, body: { isPublished: true } });

    const sit = async (token, option, text) => {
      await api('POST', '/api/exams/join', { token, body: { accessCode: created.body.accessCode } });
      const start = await api('POST', '/api/attempts/start', { token, body: { examId } });
      const attemptId = start.body.attemptId || start.body.attempt?._id;
      const answers = [{ questionId: mcq, selectedOption: option }];
      if (text) answers.push({ questionId: essay, textAnswer: text });
      const res = await api('POST', `/api/attempts/${attemptId}/submit`, { token, body: { answers } });
      return { attemptId, result: res.body };
    };
    const a1 = await sit(s1, 0, 'Because of osmosis.');
    const a2 = await sit(s2, 1, '');

    // Own scope: the shared setup above has its own exam.
    {
    const teach = async (n) => {
      const r = await api('POST', '/api/auth/register', { body: {
        name: `Teacher ${n}`, email: `t${n}@test.com`, password: 'secret123', role: 'teacher',
        schoolId: '000000000000000000000001' } });
      const users = (await api('GET', '/api/admin/users?limit=100', { token: admin })).body;
      const found = (users.users || users).find(u => u.email === `t${n}@test.com`);
      await api('PATCH', `/api/admin/users/${found._id}/approve-teacher`, { token: admin });
      const login = await api('POST', '/api/auth/login', { body: { email: `t${n}@test.com`, password: 'secret123' } });
      if (!login.body.token) throw new Error(`teacher: ${JSON.stringify([r.body, login.body])}`);
      return login.body.token;
    };
    const owner = await teach(1);
    const other = await teach(2);
    const q = (await api('POST', '/api/questions', { token: owner, body: {
      subject: 'Bio', questionText: 'Pick A', questionType: 'multiple-choice',
      options: [{ text: 'A', isCorrect: true }, { text: 'B', isCorrect: false }] } })).body;
    const qid = q._id || q.question?._id;
    const exam = (await api('POST', '/api/exams', { token: owner, body: {
      title: 'Live test', subject: 'Bio', duration: 30,
      questions: [{ question: qid, points: 2 }], settings: { duration: 30, showResults: true } } })).body;
    const examId = exam._id || exam.exam?._id;
    await api('PATCH', `/api/exams/${examId}/publish`, { token: owner, body: { isPublished: true } });
    const start = async (token) => {
      await api('POST', '/api/exams/join', { token, body: { accessCode: exam.accessCode } });
      return api('POST', '/api/attempts/start', { token, body: { examId } });
    };
    const attemptId = (await start(s1)).body.attempt._id;
    await api('PATCH', `/api/attempts/${attemptId}/answer`, { token: s1, body: { questionId: qid, selectedOption: 0 } });

    const live = (token) => api('GET', '/api/monitor/exams', { token });
    const stop = (token, id = attemptId) =>
      api('POST', `/api/monitor/attempts/${id}/stop`, { token, body: { reason: 'Talking' } });

    console.log('\nLive monitor');
    check('students cannot see live exams', (await live(s2)).status === 403);
    check('only admins see who is online',
      (await api('GET', '/api/monitor/online', { token: owner })).status === 403
      && (await api('GET', '/api/monitor/online', { token: s1 })).status === 403);
    check('ping works', (await api('POST', '/api/auth/ping', { token: s2 })).status === 204);
    await sleep(100);
    const online = (await api('GET', '/api/monitor/online', { token: admin })).body;
    const names = online.users.map(u => u.name);
    check('admin sees online users', names.includes('Student 1') && names.includes('Student 2') && online.count === names.length, JSON.stringify(online));
    check('online list carries no email or password', !/@|password/.test(JSON.stringify(online.users)));
    const rows = (await live(owner)).body.attempts;
    check('teacher sees own student writing', rows.length === 1 && rows[0].studentName === 'Student 1' && rows[0].answered === 1 && rows[0].total === 1 && !rows[0].overdue && rows[0].online, JSON.stringify(rows));
    check('admin sees it too', (await live(admin)).body.attempts.length === 1);
    check('another teacher sees nothing', (await live(other)).body.attempts.length === 0);
    check('another teacher cannot stop it', (await stop(other)).status === 403);
    check('students cannot stop', (await stop(s2)).status === 403);
    const state = () => api('GET', `/api/attempts/${attemptId}/status`, { token: s1 });
    check('status before stopping', (await state()).body.stopped === false);
    check('other students cannot read status', (await api('GET', `/api/attempts/${attemptId}/status`, { token: s2 })).status === 404);
    check('owner stops the exam', (await stop(owner)).status === 200);
    const after = (await state()).body;
    check('student app is told', after.stopped && after.status === 'completed' && after.reason === 'Talking', JSON.stringify(after));
    const result = (await api('POST', `/api/attempts/${attemptId}/submit`, { token: s1, body: {
      answers: [{ questionId: qid, selectedOption: 1 }] } })).body;
    check('saved answer was marked, later changes ignored', result.score === 2, JSON.stringify(result));
    check('late autosave refused', (await api('PATCH', `/api/attempts/${attemptId}/answer`, { token: s1, body: { questionId: qid, selectedOption: 1 } })).status === 404);
    check('cannot stop twice', (await stop(owner)).status === 409);
    const again = await start(s1);
    check('stopped student cannot restart', again.status === 403, JSON.stringify(again));
    check('stopped exam leaves live list', (await live(owner)).body.attempts.length === 0);
    const stats = (await api('GET', `/api/exams/${examId}/stats`, { token: owner })).body;
    check('results show who stopped it', stats.attempts[0].stoppedByName === 'Teacher 1' && stats.attempts[0].stopReason === 'Talking', JSON.stringify(stats.attempts));
    await api('DELETE', `/api/attempts/${attemptId}`, { token: owner });
    check('deleting the attempt allows a retake', (await start(s1)).status === 201);
    check('admin can stop too', (await stop(admin, (await live(admin)).body.attempts[0].attemptId)).status === 200);
    }
  } finally {
    server.kill();
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
