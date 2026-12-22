/**
 * Essay marking, question analysis and security-question password reset.
 * Runs the real app on the in-memory stub.
 *
 * Run: node scripts/test-marking-and-reset.js
 */
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const PORT = 5191;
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
    check('results list sends no raw answers or questions',
      stats.attempts.length === 2 && stats.attempts.every(a => !a.answers) && !stats.exam.questions);
    check('students cannot read analysis', (await api('GET', `/api/exams/${examId}/stats`, { token: s1 })).status === 403);

    console.log('\nPassword reset');
    const Q = "What is your mother's maiden name?";
    const setQ = (token, extra = {}) => api('PUT', '/api/auth/security-question', {
      token, body: { question: Q, answer: 'Adeyemi  Okafor', currentPassword: 'secret123', ...extra },
    });
    const search = (identifier) =>
      api('POST', '/api/auth/recovery-question', { body: { identifier } });
    const reset = (identifier, answer, newPassword) =>
      api('POST', '/api/auth/reset-password', { body: { identifier, answer, newPassword } });

    check('wrong current password cannot set it', (await setQ(s1, { currentPassword: 'nope' })).status === 400);
    check('question must come from the list', (await setQ(s1, { question: 'Mine?' })).status === 400);
    check('short answer refused', (await setQ(s1, { answer: 'ab' })).status === 400);
    check('admin cannot set one', (await setQ(admin)).status === 400);
    check('student sets a question', (await setQ(s1)).status === 200);
    const own = (await api('GET', '/api/auth/security-question', { token: s1 })).body;
    check('owner sees question, never the answer', own.question === Q && !JSON.stringify(own).match(/Okafor|\$2/i));

    const found = (await search('mat1')).body;
    check('search shows short name and question', found.name === 'Student 1.' && found.question === Q, JSON.stringify(found));
    check('nothing else is returned', Object.keys(found).sort().join() === 'name,question');
    const ghost = await search('nobody@test.com');
    check('unknown account is not found', ghost.status === 404 && !ghost.body.question, JSON.stringify(ghost));
    const bare = (await search('mat2')).body;
    check('account without a question says so', bare.name === 'Student 2.' && bare.question === null, JSON.stringify(bare));
    const boss = (await search('admin@test.com')).body;
    check('admin gets no name or question', boss.name === null && boss.question === null, JSON.stringify(boss));

    const from = async (address) => (await fetch(`http://127.0.0.1:${PORT}/api/auth/recovery-question`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': address },
      body: JSON.stringify({ identifier: 'mat1' }),
    })).status;
    let last;
    for (let i = 0; i < 100; i++) last = await from('10.0.0.1');
    check('100 searches from one network are allowed', last === 200);
    check('the next one is refused', (await from('10.0.0.1')) === 429);
    check('other networks are unaffected', (await from('10.0.0.2')) === 200);

    check('wrong answer refused', (await reset('mat1', 'wrong', 'fresh-pass-1')).status === 400);
    check('123456 refused', (await reset('mat1', 'adeyemi okafor', '123456')).status === 400);
    await sleep(1100); // token timestamps are whole seconds
    check('right answer ignores case and spacing', (await reset('mat1', '  ADEYEMI okafor ', 'fresh-pass-1')).status === 200);
    check('old session is signed out', (await api('GET', '/api/auth/me', { token: s1 })).status === 401);
    check('other accounts stay signed in', (await api('GET', '/api/auth/me', { token: s2 })).status === 200);
    const login = await api('POST', '/api/auth/login', { body: { email: 's1@test.com', password: 'fresh-pass-1' } });
    check('new password signs in', login.status === 200);

    await setQ(s2);
    for (let i = 0; i < 5; i++) await reset('s2@test.com', 'wrong', 'fresh-pass-3');
    check('locked after five wrong answers', (await reset('s2@test.com', 'adeyemi okafor', 'fresh-pass-3')).status === 400);

    const me = (await api('GET', '/api/auth/me', { token: s2 })).body;
    const userId = me.user?._id || me.user?.id || me._id || me.id;
    const adminReset = await api('POST', `/api/admin/users/${userId}/reset-password`, { token: admin });
    check('admin can still issue a temporary password', adminReset.status === 200, JSON.stringify(adminReset.body));
    const after = (await api('GET', '/api/auth/security-question', { token: s2 })).body;
    check('admin reset clears the old question', after.question === null, JSON.stringify(after));
    console.log('\nBulk schools');
    const bulk = (names, token = admin) => api('POST', '/api/admin/schools/bulk', { token, body: { names } });
    check('students cannot bulk add', (await bulk(['X University'], s2)).status === 403);
    check('empty list refused', (await bulk(['', '  '])).status === 400);
    check('non-list refused', (await bulk('X University')).status === 400);
    const b = (await bulk([
      'University of Lagos', '  university   of lagos ', '', 'TEST UNIVERSITY', 'Lead City University', 'x'.repeat(121),
    ])).body;
    check('adds only new names', b.added.join() === 'University of Lagos,Lead City University', JSON.stringify(b));
    check('reports repeats and existing', b.skipped.length === 2 && b.invalid.length === 1, JSON.stringify(b));
    const again = (await bulk(['Lead City University'])).body;
    check('pasting again adds nothing', again.added.length === 0);
    const list = (await api('GET', '/api/admin/schools', { token: admin })).body.schools;
    check('school list has no duplicates', list.length === 3, JSON.stringify(list.map(x => x.name)));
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
