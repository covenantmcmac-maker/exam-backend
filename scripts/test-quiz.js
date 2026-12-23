/**
 * Daily quiz, streaks and leaderboards. Real app on the in-memory stub.
 *
 * Run: node scripts/test-quiz.js
 */
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const PORT = 5195;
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

/** Before the start date the quiz works, but nothing counts on the leaderboard. */
async function beforeTheStart() {
  console.log('\nBefore the competition starts');
  const server = spawn('node', [path.join(__dirname, 'run-with-stub.js')], {
    env: { ...process.env, PORT: String(PORT), JWT_SECRET: 'test-secret', MONGO_URI: 'stub', STUB_SEED_SCHOOL: 'true',
      STUB_ADMIN_EMAIL: 'admin@test.com', PAYSTACK_SECRET_KEY: '', REGISTRATION_FEE: '0', STUDENT_REGISTRATION_FEE: '0',
      LEADERBOARD_START: '99990104' },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  try {
    for (let i = 0; i < 100; i++) {
      if (await api('GET', '/api/config').catch(() => null)) break;
      await sleep(100);
    }
    const admin = (await api('POST', '/api/auth/login', { body: { email: 'admin@test.com', password: 'secret123' } })).body.token;
    const token = (await api('POST', '/api/auth/register', { body: { name: 'Early Bird', email: 'e@test.com', password: 'secret123',
      matricNumber: 'E1', schoolId: '000000000000000000000001' } })).body.token;
    for (let i = 0; i < 5; i++) {
      await api('POST', '/api/questions', { token: admin, body: { subject: 'Bio', questionText: `Q${i}`, questionType: 'true-false',
        isPastQuestion: true, options: [{ text: 'True', isCorrect: true }, { text: 'False', isCorrect: false }] } });
    }
    const quiz = (await api('POST', '/api/quiz/start', { token })).body;
    const sent = await api('POST', '/api/quiz/submit', { token, body: { day: quiz.day, answers: [0, 0, 0, 0, 0] } });
    check('quiz can be played', sent.body.score === 5, JSON.stringify(sent.body));
    const board = (await api('GET', '/api/quiz/leaderboard', { token })).body;
    check('leaderboard waits for the start date', board.startsOn === 99990104 && board.players === 0 && !board.mine, JSON.stringify(board));
  } finally {
    server.kill();
  }
}

async function main() {
  const server = spawn('node', [path.join(__dirname, 'run-with-stub.js')], {
    env: {
      ...process.env,
      PORT: String(PORT),
      JWT_SECRET: 'test-secret',
      MONGO_URI: 'stub',
      STUB_SEED_SCHOOL: 'true',
      // Count every day, so scores made by this run appear.
      LEADERBOARD_START: process.env.LEADERBOARD_START || '0',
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

    {
      const { periodRange, streakFrom, today } = require('../services/quiz-dates');
      const at = Date.parse('2026-12-21T23:30:00Z'); // already the 22nd in Nigeria
      const range = (p, prev) => Object.values(periodRange(p, prev, at)).join('-');
      console.log('\nDates');
      check('day changes at Nigerian midnight', today(at) === 20261222);
      check('week runs Monday to Sunday', range('week') === '20261221-20261227' && range('week', true) === '20261214-20261220');
      check('month', range('month') === '20261201-20261231' && range('month', true) === '20261101-20261130');
      check('semesters end June and December', range('semester') === '20260701-20261231' && range('semester', true) === '20260101-20260630');
      check('semester across a year', Object.values(periodRange('semester', true, Date.parse('2027-02-01'))).join('-') === '20260701-20261231');
      check('streak counts back and survives an unplayed today', streakFrom([20261221, 20261220, 20261218], at) === 2 && streakFrom([20261220], at) === 0);

      console.log('\nQuiz');
      const get = (url, token) => api('GET', `/api/quiz/${url}`, { token });
      const post = (url, token, body) => api('POST', `/api/quiz/${url}`, { token, body });
      check('no quiz without enough past questions', (await get('today', s1)).body.available === false);
      const ids = [];
      for (let i = 0; i < 6; i++) {
        const made = (await api('POST', '/api/questions', { token: admin, body: {
          subject: 'Bio', questionText: `Past ${i}`, questionType: 'multiple-choice', isPastQuestion: true,
          explanation: 'Because.',
          options: [{ text: 'right', isCorrect: true }, { text: 'wrong', isCorrect: false }, { text: 'other', isCorrect: false }] } })).body;
        ids.push(made._id || made.question?._id);
      }

      console.log('\nAnswer protection');
      for (const url of ['past-questions', 'past-questions/practice/generate', ids[0]]) {
        check(`student cannot read ${url === ids[0] ? 'one question' : url}`, (await api('GET', `/api/questions/${url}`, { token: s1 })).status === 403);
      }
      check('student cannot probe answers', (await api('POST', '/api/questions/past-questions/practice/submit', { token: s1, body: { answers: [{ questionId: ids[0], selectedOption: 0 }] } })).status === 403);
      check('admin still can', (await api('GET', '/api/questions/past-questions', { token: admin })).status === 200);

      check('admin stats count schools', (await api('GET', '/api/admin/stats', { token: admin })).body.totalSchools === 1);

      console.log('\nPlaying');
      const before = (await get('today', s1)).body;
      check('quiz ready but hidden until started', before.available && !before.questions && before.total === 5, JSON.stringify(before));
      check('admin cannot play', (await post('start', admin)).status === 403);
      check('cannot submit before starting', (await post('submit', s1, { day: today(), answers: [] })).status === 400);
      const one = (await post('start', s1)).body;
      const two = (await post('start', s2)).body;
      const texts = (q) => q.questions.map(x => x.text).join();
      check('5 questions, same for everyone', one.questions.length === 5 && texts(one) === texts(two));
      check('answers are not sent', !/isCorrect|correct|Because/.test(JSON.stringify(one)));
      const pick = (quiz, right) => quiz.questions.map((q, i) => q.options.find(o => o.text === (i < right ? 'right' : 'wrong')).id);
      const r1 = await post('submit', s1, { day: one.day, answers: pick(one, 3) });
      check('scored on the server, only the total returned', r1.body.score === 3 && Object.keys(r1.body).sort().join() === 'score,total', JSON.stringify(r1.body));
      check('one try only', (await post('submit', s1, { day: one.day, answers: pick(one, 5) })).status === 409 && (await post('start', s1)).status === 409);
      check('old day refused', (await post('submit', s2, { day: 20200101, answers: [] })).status === 409);
      await post('submit', s2, { day: two.day, answers: pick(two, 5) });
      const after = (await get('today', s1)).body;
      check('streak starts, today\'s answers held back', after.done && after.streak === 1 && !after.previous && !/right/.test(JSON.stringify(after)), JSON.stringify(after));

      console.log('\nLeaderboard');
      for (const period of ['week', 'month', 'semester']) {
        const b = (await get(`leaderboard?period=${period}`, s1)).body;
        check(`${period}: highest first, own place marked`, b.players === 2 && b.rows[0].points === 5 && b.rows[1].points === 3 && b.mine.rank === 2 && b.rows[1].me, JSON.stringify(b));
      }
      const pub = (await get('leaderboard', s1)).body;
      check('students see no emails or matric numbers', !/@|MAT/.test(JSON.stringify(pub)) && pub.eligibleQuestions === undefined);
      const own = (await get('leaderboard', admin)).body;
      check('admin can contact the winner', own.rows[0].email === 's2@test.com' && own.rows[0].matricNumber === 'MAT2' && own.eligibleQuestions === 6, JSON.stringify(own));
      check('no start notice once running', own.startsOn === null);
      check('last period is separate', (await get('leaderboard?period=week&previous=true', s1)).body.players === 0);
      const s2Id = (await api('GET', '/api/auth/me', { token: s2 })).body;
      const gone = await api('DELETE', `/api/admin/users/${s2Id._id || s2Id.id || s2Id.user?._id || s2Id.user?.id}`, { token: admin });
      const left = (await get('leaderboard', s1)).body;
      check('removing an account moves the rest up', gone.status === 200 && left.players === 1 && left.rows[0].rank === 1 && left.mine.rank === 1, JSON.stringify([gone.body, left]));
    }
  } finally {
    server.kill();
  }
  await beforeTheStart();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
