/**
 * Essay marking, question analysis and emailed password reset.
 * Runs the real app on the in-memory stub, with a local stand-in for Brevo.
 *
 * Run: node scripts/test-marking-and-reset.js
 */
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const PORT = 5191;
const MAIL_PORT = 5192;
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
  const mails = [];
  const mailServer = http.createServer((req, res) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => {
      mails.push({ key: req.headers['api-key'], ...JSON.parse(data) });
      res.writeHead(201).end('{}');
    });
  });
  await new Promise((r) => mailServer.listen(MAIL_PORT, r));

  const server = spawn('node', [path.join(__dirname, 'run-with-stub.js')], {
    env: {
      ...process.env,
      PORT: String(PORT),
      JWT_SECRET: 'test-secret',
      MONGO_URI: 'stub',
      STUB_SEED_SCHOOL: 'true',
      STUB_ADMIN_EMAIL: 'admin@test.com',
      BREVO_API_KEY: 'test-key',
      BREVO_BASE_URL: `http://127.0.0.1:${MAIL_PORT}`,
      EMAIL_FROM: 'exams@test.com',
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

    console.log('\nMarking');
    check('essay submission waits for marking', a1.result.pendingReview === true && a1.result.passed === undefined, JSON.stringify(a1.result));
    check('blank essay needs no marking', a2.result.pendingReview === false && a2.result.passed === false, JSON.stringify(a2.result));

    let stats = (await api('GET', `/api/exams/${examId}/stats`, { token: admin })).body;
    check('unmarked script left out of figures', stats.stats.awaitingMarking === 1 && stats.stats.averageScore === 0, JSON.stringify(stats.stats));

    const sheet = await api('GET', `/api/attempts/${a1.attemptId}/marking`, { token: admin });
    check('teacher sees the written answer', sheet.body.questions?.length === 1 && sheet.body.questions[0].textAnswer === 'Because of osmosis.' && sheet.body.questions[0].marked === false, JSON.stringify(sheet.body));
    check('student cannot open marking', (await api('GET', `/api/attempts/${a1.attemptId}/marking`, { token: s1 })).status === 403);

    const grade = (questionId, pointsEarned, token = admin) =>
      api('PATCH', `/api/attempts/${a1.attemptId}/grade`, { token, body: { grades: [{ questionId, pointsEarned }] } });
    check('student cannot mark', (await grade(essay, 10, s1)).status === 403);
    check('mark above maximum refused', (await grade(essay, 11)).status === 400);
    check('negative mark refused', (await grade(essay, -1)).status === 400);
    check('text mark refused', (await grade(essay, '5')).status === 400);
    check('multiple-choice cannot be hand marked', (await grade(mcq, 0)).status === 400);

    let g = await grade(essay, 6);
    check('marking adds to the score', g.body.attempt?.score === 8 && g.body.passed === true && g.body.attempt.pendingReview === false, JSON.stringify(g.body));
    g = await grade(essay, 6);
    check('marking again does not double count', g.body.attempt?.score === 8, JSON.stringify(g.body));
    g = await grade(essay, 1);
    check('a mark can be corrected', g.body.attempt?.score === 3 && g.body.passed === false);
    const mine = (await api('GET', '/api/attempts/my-attempts', { token: s1 })).body[0];
    check('student sees the marked score', mine.score === 3 && mine.pendingReview === false, JSON.stringify(mine));

    console.log('\nQuestion analysis');
    stats = (await api('GET', `/api/exams/${examId}/stats`, { token: admin })).body;
    const [q1, q2] = stats.questionStats;
    check('multiple choice: half missed, options counted', q1.missedPercent === 50 && q1.options[0].count === 1 && q1.options[1].count === 1, JSON.stringify(q1));
    check('essay: both missed, one blank', q2.missed === 2 && q2.skipped === 1 && q2.averagePercent === 5, JSON.stringify(q2));
    check('students cannot read analysis', (await api('GET', `/api/exams/${examId}/stats`, { token: s1 })).status === 403);

    console.log('\nPassword reset');
    check('app is told email reset is on', (await api('GET', '/api/config')).body.emailResetEnabled === true);
    const unknown = await api('POST', '/api/auth/forgot-password', { body: { identifier: 'nobody@test.com' } });
    const known = await api('POST', '/api/auth/forgot-password', { body: { identifier: 'mat1' } });
    await sleep(400);
    check('same reply for unknown and real accounts', unknown.status === 200 && JSON.stringify(unknown.body) === JSON.stringify(known.body));
    check('one email, to the account address', mails.length === 1 && mails[0].to[0].email === 's1@test.com' && mails[0].key === 'test-key');
    await api('POST', '/api/auth/forgot-password', { body: { identifier: 's1@test.com' } });
    await sleep(300);
    check('no second email within a minute', mails.length === 1);

    const code = mails[0].textContent.match(/\b\d{6}\b/)[0];
    const wrong = code === '000000' ? '111111' : '000000';
    const reset = (c, newPassword, identifier = 's1@test.com') =>
      api('POST', '/api/auth/reset-password', { body: { identifier, code: c, newPassword } });
    check('wrong code refused', (await reset(wrong, 'fresh-pass-1')).status === 400);
    check('123456 refused', (await reset(code, '123456')).status === 400);
    await sleep(1100); // token timestamps are whole seconds
    check('right code changes password', (await reset(code, 'fresh-pass-1')).status === 200);
    check('code cannot be reused', (await reset(code, 'fresh-pass-2')).status === 400);
    check('old session is signed out', (await api('GET', '/api/auth/me', { token: s1 })).status === 401);
    check('other accounts stay signed in', (await api('GET', '/api/auth/me', { token: s2 })).status === 200);
    const login = await api('POST', '/api/auth/login', { body: { email: 's1@test.com', password: 'fresh-pass-1' } });
    check('new password signs in', login.status === 200);
    check('new session works', (await api('GET', '/api/auth/me', { token: login.body.token })).status === 200);

    await api('POST', '/api/auth/forgot-password', { body: { identifier: 's2@test.com' } });
    await sleep(300);
    const code2 = mails[1].textContent.match(/\b\d{6}\b/)[0];
    const bad = code2 === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) await reset(bad, 'fresh-pass-3', 's2@test.com');
    check('five wrong guesses kill the code', (await reset(code2, 'fresh-pass-3', 's2@test.com')).status === 400);
  } finally {
    server.kill();
    mailServer.close();
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
