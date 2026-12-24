/**
 * Student Businesses listings. Runs the real app on the in-memory stub.
 *
 * Run: node scripts/test-businesses.js
 */
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

const PORT = 5193;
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

    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const add = (body, token = admin) => api('POST', '/api/businesses', {
      token, body: { name: 'Tola Bakes', whatsapp: '0803 123 4567', ...body },
    });
    const list = async (token) => (await api('GET', '/api/businesses', { token })).body.businesses;
    const patch = (id, body) => api('PATCH', `/api/businesses/${id}`, { token: admin, body });

    console.log('\nStudent businesses');
    check('students cannot add', (await add({}, s1)).status === 403);
    check('signed-out cannot list', (await api('GET', '/api/businesses')).status === 401);
    check('bad number refused', (await add({ whatsapp: '123' })).status === 400);
    check('bad photo refused', (await add({ photo: 'data:image/svg+xml;base64,AAAA' })).status === 400);
    check('bad months refused', (await add({ months: 0 })).status === 400);
    const made = await add({ featured: true, photo: png, months: 2 });
    const id = made.body.business?._id;
    check('admin adds a business', made.status === 201 && made.body.business.whatsapp === '2348031234567', JSON.stringify(made.body));

    const seen = (await list(s1))[0];
    check('student sees it', seen?.name === 'Tola Bakes' && !!seen.photoPath);
    check('counts and photo data are not sent to students', !('views' in seen) && !('taps' in seen) && !('photo' in seen));
    const img = await fetch(`http://127.0.0.1:${PORT}${seen.photoPath}`);
    check('photo is served as an image', img.status === 200 && img.headers.get('content-type').startsWith('image/png'));
    check('featured business offered for home', (await api('GET', '/api/businesses/featured', { token: s1 })).body.business?._id === id);
    check('student tap accepted', (await api('POST', `/api/businesses/${id}/tap`, { token: s1 })).status === 204);
    check('asking for featured does not count as a view', (await list(admin))[0].views === 1);
    await api('POST', `/api/businesses/${id}/view`, { token: s1 });
    await api('POST', `/api/businesses/${id}/view`, { token: admin });
    await list(admin);
    await api('POST', `/api/businesses/${id}/tap`, { token: admin });
    let mine = (await list(admin))[0];
    check('views and taps counted, admin visits ignored', mine.views === 2 && mine.taps === 1, JSON.stringify(mine));

    check('students cannot edit or remove',
      (await api('PATCH', `/api/businesses/${id}`, { token: s1, body: { name: 'x' } })).status === 403
      && (await api('DELETE', `/api/businesses/${id}`, { token: s1 })).status === 403);
    const before = new Date(mine.expiresAt).getTime();
    const renewed = (await patch(id, { renewMonths: 1 })).body.business;
    check('renewing adds to the remaining time', new Date(renewed.expiresAt).getTime() - before === 30 * 86400000);
    await patch(id, { isActive: false });
    check('paused listing hidden', (await list(s1)).length === 0);
    check('paused listing not featured', (await api('GET', '/api/businesses/featured', { token: s1 })).body.business === null);
    check('admin still sees it', (await list(admin)).length === 1);
    await patch(id, { isActive: true, featured: false });
    check('unfeatured stays listed, leaves home',
      (await list(s1)).length === 1
      && (await api('GET', '/api/businesses/featured', { token: s1 })).body.business === null);
    const both = await patch(id, { links: { instagram: '@tola.bakes', tiktok: 'tolabakes', x: 'https://twitter.com/tola', website: 'tolabakes.com', facebook: '' } });
    const links = both.body.business?.links || {};
    check('user names and links become addresses',
      links.instagram === 'https://instagram.com/tola.bakes' && links.tiktok === 'https://tiktok.com/@tolabakes'
      && links.x === 'https://twitter.com/tola' && links.website === 'https://tolabakes.com/' && !('facebook' in links), JSON.stringify(both.body));
    for (const [key, value] of [['instagram', 'https://evil.com/tola'], ['website', 'javascript:alert(1)'], ['facebook', 'Tola Bakes'], ['telegram', 't.me']]) {
      check(`bad ${key} refused`, (await patch(id, { links: { [key]: value } })).status === 400);
    }
    check('students see the links', (await list(s1))[0].links.instagram === links.instagram);
    check('WhatsApp can be removed when links remain', (await patch(id, { whatsapp: '' })).body.business?.whatsapp === '');
    check('cannot remove every contact', (await patch(id, { links: {} })).status === 400);
    check('needs some contact', (await add({ whatsapp: '' })).status === 400);
    const social = await add({ whatsapp: undefined, links: { instagram: 'only.insta' } });
    check('a business without WhatsApp is accepted', social.status === 201, JSON.stringify(social.body));
    await api('DELETE', `/api/businesses/${social.body.business?._id}`, { token: admin });
    const extra = [];
    for (const name of ['Two', 'Three']) extra.push((await add({ name, featured: true })).body.business._id);
    await add({ name: 'Plain' });
    await patch(id, { featured: true });
    const home = (await api('GET', '/api/businesses/featured', { token: s1 })).body;
    check('home gets every featured business only',
      home.businesses.map(b => b.name).sort().join() === 'Three,Tola Bakes,Two', JSON.stringify(home));
    check('older website still gets one', home.business?._id === home.businesses[0]._id);
    for (const other of (await list(admin)).filter(b => b._id !== id)) await api('DELETE', `/api/businesses/${other._id}`, { token: admin });
    check('unknown id is 404', (await patch('nonsense', {})).status === 404);
    await api('DELETE', `/api/businesses/${id}`, { token: admin });
    check('admin removes it', (await list(admin)).length === 0);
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
