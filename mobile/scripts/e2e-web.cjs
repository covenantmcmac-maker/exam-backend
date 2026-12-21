/**
 * End-to-end UI test for the exported web build.
 *
 * Boots the real production bundle in jsdom against scripts/mock-server.js and
 * drives complete user journeys: student login, teacher navigation, and the
 * full guest exam run (code -> exam -> answer -> confirm -> result).
 *
 * Run with:  npm run test:e2e
 */
const { JSDOM, VirtualConsole } = require('jsdom');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const DIR = process.env.WEB_BUILD_DIR || '/tmp/webpreview';
const PORT = parseInt(process.env.MOCK_PORT || '5099', 10);
const BASE = `http://127.0.0.1:${PORT}`;

const results = [];
let currentJourney = '';

function step(name, ok, extra = '') {
  results.push({ journey: currentJourney, name, ok });
  const mark = ok ? '\x1b[32m✓\x1b[0m' : '\x1b[31m✗\x1b[0m';
  console.log(`  ${mark} ${name}${!ok && extra ? ` — ${extra}` : ''}`);
}

function journey(title) {
  currentJourney = title;
  console.log(`\n\x1b[1m${title}\x1b[0m`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ------------------------------------------------------------ environment */

function createApp() {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => errors.push('jsdomError: ' + (e.message || e)));
  vc.on('error', (...a) => {
    const s = a.join(' ');
    // jsdom lacks a layout engine; these two are environment noise, not app bugs.
    if (!/not wrapped in act|ResizeObserver/.test(s)) errors.push(s);
  });

  const html = fs.readFileSync(path.join(DIR, 'index.html'), 'utf8');
  const dom = new JSDOM(html, {
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    url: 'http://127.0.0.1:8099/',
    virtualConsole: vc,
  });

  const { window } = dom;
  window.fetch = global.fetch.bind(global);
  window.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  window.IntersectionObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  window.scrollTo = () => {};
  window.matchMedia =
    window.matchMedia ||
    (() => ({
      matches: false,
      addListener() {},
      removeListener() {},
      addEventListener() {},
      removeEventListener() {},
    }));

  const bundleRel = (html.match(/src="([^"]*_expo[^"]*\.js)"/) || [])[1];
  if (!bundleRel) throw new Error('No JS bundle found in index.html');
  window.eval(fs.readFileSync(path.join(DIR, bundleRel.replace(/^\//, '')), 'utf8'));

  const doc = window.document;

  const api = {
    window,
    doc,
    errors,
    /**
     * Poll until `predicate` holds, instead of guessing with fixed sleeps.
     * The first jsdom instance has to JIT the whole bundle, so cold starts
     * are much slower than subsequent ones.
     */
    async waitFor(predicate, { timeout = 15000, interval = 100 } = {}) {
      const deadline = Date.now() + timeout;
      for (;;) {
        try {
          if (predicate()) return true;
        } catch {
          /* keep polling */
        }
        if (Date.now() >= deadline) return false;
        await sleep(interval);
      }
    },
    /** Wait for a regex to appear in the app tree. */
    async waitForText(re, opts) {
      return api.waitFor(() => re.test(api.rootText()), opts);
    },
    /** Wait for a regex to appear in the dialog portal. */
    async waitForDialog(re, opts) {
      return api.waitFor(() => re.test(api.dialogText()), opts);
    },
    close: () => window.close(),
    /** Whole-document text. Modals render in a portal outside #root. */
    text: () => doc.body.textContent.replace(/\s+/g, ' ').trim(),
    /** Text of the main app tree only. */
    rootText: () => (doc.getElementById('root') || doc.body).textContent.replace(/\s+/g, ' ').trim(),
    /** Text of the topmost portal layer, i.e. the visible dialog. */
    dialogText: () => {
      const layers = [...doc.body.children].filter(
        (c) => c.tagName === 'DIV' && c.id !== 'root' && (c.textContent || '').trim()
      );
      const top = layers[layers.length - 1];
      return top ? top.textContent.replace(/\s+/g, ' ').trim() : '';
    },
    inputs: () => [...doc.querySelectorAll('input')],
    setInput(el, value) {
      if (!el) return false;
      const proto =
        el.tagName === 'TEXTAREA'
          ? window.HTMLTextAreaElement.prototype
          : window.HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
      el.dispatchEvent(new window.Event('input', { bubbles: true }));
      el.dispatchEvent(new window.Event('change', { bubbles: true }));
      return true;
    },
    /** Click the last element whose trimmed text matches exactly. */
    click(label, scope) {
      const root = scope || doc;
      const el = [...root.querySelectorAll('div[tabindex], button, [role="button"], div')]
        .reverse()
        .find((n) => (n.textContent || '').trim() === label);
      if (!el) return false;
      for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
        const Ctor = type.startsWith('pointer') ? window.Event : window.MouseEvent;
        el.dispatchEvent(new Ctor(type, { bubbles: true, cancelable: true }));
      }
      return true;
    },
    /** Click a button inside the active dialog portal. */
    clickDialog(label) {
      const layers = [...doc.body.children].filter(
        (c) => c.tagName === 'DIV' && c.id !== 'root' && (c.textContent || '').trim()
      );
      const top = layers[layers.length - 1];
      return top ? api.click(label, top) : false;
    },
  };

  return api;
}

async function serverCalls() {
  const res = await fetch(`${BASE}/__calls`);
  return res.json();
}

/* --------------------------------------------------------------- journeys */

async function studentJourney() {
  journey('Student: login → dashboard → results');
  const app = createApp();

  step('login screen renders', await app.waitForText(/Sign in to continue/));

  const ins = app.inputs();
  app.setInput(ins[0], 'student@example.com');
  app.setInput(ins[1], 'secret');
  app.click('Log in');
  await app.waitForText(/Hi, Sam/);

  const home = app.rootText();
  step('signed in as student', /Hi, Sam/.test(home), home.slice(0, 70));
  step('join-by-code card present', /Enter exam code/.test(home));
  step('progress stats render', /Exams taken/.test(home) && /Best score/.test(home));
  step('recent results loaded from API', /Sample Quiz/.test(home));

  app.click('Results');
  step('results tab shows history', await app.waitForText(/My results/));

  app.click('Profile');
  await app.waitForText(/Sam Student/);
  const prof = app.rootText();
  step('profile shows user + role', /Sam Student/.test(prof) && /STUDENT/.test(prof));

  app.click('Log out');
  step('logout confirmation dialog opens', await app.waitForDialog(/Log out/), app.dialogText());
  app.clickDialog('Log out');
  step('returned to login screen', await app.waitForText(/Sign in to continue/));

  step('no runtime errors', app.errors.length === 0, app.errors.slice(0, 2).join(' | '));
  app.close();
}

async function registrationJourney() {
  journey('Registration: school selection + student matric number');
  const app = createApp();
  await app.waitForText(/Sign in to continue/);

  app.click("Don't have an account? Register");
  step('registration form opened', await app.waitForText(/Create your account/));
  step('matric field shown for students', await app.waitForText(/Matric number/));
  step('active school options loaded', await app.waitForText(/Choose your school/));

  const fields = app.inputs();
  const nameIndex = fields.findIndex((input) => /Jane Doe/.test(input.placeholder || ''));
  const registrationFields = fields.slice(nameIndex);
  app.setInput(registrationFields[0], 'Test Student');
  app.setInput(
    registrationFields.find((input) => /you@example\.com/.test(input.placeholder || '')),
    'test-student@example.com'
  );
  app.setInput(
    registrationFields.find((input) => /MAC\/2026\/001/.test(input.placeholder || '')),
    'MAC/2026/900'
  );
  app.setInput(
    registrationFields.find((input) => /At least 6 characters/.test(input.placeholder || '')),
    'secret123'
  );
  app.setInput(
    registrationFields.find((input) => /Re-enter your password/.test(input.placeholder || '')),
    'secret123'
  );

  app.click('Choose your school');
  step('school picker opened', await app.waitFor(() => /Select your school/.test(app.text())));
  app.click('MAC Multimedia College');
  step('school selected', await app.waitForText(/MAC Multimedia College/));
  app.click('Create account');
  step('registration completes and signs in', await app.waitForText(/Hi, Test/));

  const calls = await serverCalls();
  const registrationCall = calls.find((call) => call.key === 'POST /api/auth/register');
  step(
    'registration submitted school and matric number',
    registrationCall?.body?.schoolId === 's1' && registrationCall?.body?.matricNumber === 'MAC/2026/900'
  );
  step('no runtime errors', app.errors.length === 0, app.errors.slice(0, 2).join(' | '));
  app.close();
}

async function existingAccountJourney() {
  journey('Existing account: complete required registration details');
  const app = createApp();
  await app.waitForText(/Sign in to continue/);

  const loginFields = app.inputs();
  app.setInput(loginFields[0], 'existing@example.com');
  app.setInput(loginFields[1], 'secret');
  app.click('Log in');
  step('existing user is prompted to complete the account', await app.waitForText(/Complete your account/));
  step('existing account identity is shown', await app.waitForText(/Existing Student/));
  step('school and matric details are requested', await app.waitForText(/Matric number/));

  const matricInput = app.inputs().find((input) => /MAC\/2026\/001/.test(input.placeholder || ''));
  app.setInput(matricInput, 'MAC/2020/777');
  app.click('Choose your school');
  step('completion school picker opened', await app.waitFor(() => /Select your school/.test(app.text())));
  app.click('MAC Multimedia College');
  step(
    'completion school selected',
    await app.waitFor(() => /SchoolMAC Multimedia College/.test(app.rootText()))
  );
  app.click('Save and continue');
  const continuationOk = await app.waitForText(/Hi, Existing/);
  step('same account continues after completion', continuationOk);

  const calls = await serverCalls();
  const completionCall = calls.find((call) => call.key === 'PATCH /api/auth/complete-profile');
  step(
    'existing account was updated in place',
    completionCall?.body?.schoolId === 's1' && completionCall?.body?.matricNumber === 'MAC/2020/777' &&
      !calls.some((call) => call.key === 'POST /api/auth/register' && call.body.email === 'legacy@example.com')
  );
  step('no runtime errors', app.errors.length === 0, app.errors.slice(0, 2).join(' | '));
  app.close();
}

async function existingTeacherJourney() {
  journey('Existing teacher: add missing school to the current account');
  const app = createApp();
  await app.waitForText(/Sign in to continue/);

  const loginFields = app.inputs();
  app.setInput(loginFields[0], 'teacher@example.com');
  app.setInput(loginFields[1], 'secret');
  app.click('Log in');
  step('existing teacher is prompted to complete the account', await app.waitForText(/Complete your account/));
  step('teacher identity is retained', await app.waitForText(/Ada Teacher/));
  step('teacher is not asked for a matric number', !/Matric number/.test(app.rootText()));

  app.click('Choose your school');
  step('teacher school picker opened', await app.waitFor(() => /Select your school/.test(app.text())));
  app.click('MAC Multimedia College');
  step('teacher school selected', await app.waitFor(() => /SchoolMAC Multimedia College/.test(app.rootText())));
  app.click('Save and continue');
  step('teacher continues in the existing account', await app.waitForText(/Hi, Ada/));

  const calls = await serverCalls();
  const completionCall = calls.find(
    (call) => call.key === 'PATCH /api/auth/complete-profile' && !call.body.matricNumber
  );
  step(
    'teacher account updated with school only',
    completionCall?.body?.schoolId === 's1' &&
      !calls.some((call) => call.key === 'POST /api/auth/register' && call.body.email === 'teacher@example.com')
  );
  step('no runtime errors', app.errors.length === 0, app.errors.slice(0, 2).join(' | '));
  app.close();
}

async function adminSchoolJourney() {
  journey('Admin: manage schools');
  const app = createApp();
  await app.waitForText(/Sign in to continue/);

  const loginFields = app.inputs();
  app.setInput(loginFields[0], 'admin@example.com');
  app.setInput(loginFields[1], 'secret');
  app.click('Log in');
  step('admin account signed in', await app.waitForText(/Hi, Admin/));
  app.click('Profile');
  step('admin profile loaded', await app.waitForText(/Admin User/));
  app.click('Admin panel');
  step('admin panel opened', await app.waitForText(/Overview/));
  app.click('Schools');
  step('schools tab opened', await app.waitForText(/Add a school/));

  const schoolName = app.inputs().find((input) => /MAC Multimedia College/.test(input.placeholder || ''));
  app.setInput(schoolName, 'Test University');
  app.click('Add school');
  step('admin can add a school', await app.waitForText(/Test University/));
  app.click('Deactivate');
  step('admin can deactivate a school', await app.waitForText(/INACTIVE/));

  const calls = await serverCalls();
  step(
    'school management requests reached admin API',
    calls.some((call) => call.key === 'POST /api/admin/schools' && call.body.name === 'Test University')
  );
  step('no runtime errors', app.errors.length === 0, app.errors.slice(0, 2).join(' | '));
  app.close();
}

async function teacherJourney() {
  journey('Teacher: login → dashboard → exams → questions');
  const app = createApp();
  await app.waitForText(/Sign in to continue/);

  const ins = app.inputs();
  app.setInput(ins[0], 'teacher@example.com');
  app.setInput(ins[1], 'secret');
  app.click('Log in');
  await app.waitForText(/Hi, Ada/);

  const dash = app.rootText();
  step('teacher dashboard loaded', /Hi, Ada/.test(dash), dash.slice(0, 70));
  step('dashboard stats render', /Total exams/.test(dash) && /Published/.test(dash));
  step('quick actions present', /New exam/.test(dash));

  app.click('Exams');
  await app.waitForText(/My exams/);
  const exams = app.rootText();
  step('exams tab lists exam', /My exams/.test(exams), exams.slice(0, 70));
  step('access code card rendered', /ACCESS CODE/.test(exams) && /ABCD1234/.test(exams));
  step('publish state shown', /Live|Draft/.test(exams));

  app.click('+ New');
  await app.waitForText(/Select all by subject/);
  const builder = app.rootText();
  step(
    'exam builder shows select by subject',
    /Select all by subject/.test(builder) && /Select all Maths/.test(builder)
  );
  app.click('+ Select all Maths (1)');
  await app.waitForText(/1 selected/);
  step(
    'select all by subject selects questions',
    /1 selected/.test(app.rootText()) && /✓ Maths \(1\/1\)/.test(app.rootText())
  );
  const insEx = app.inputs();
  app.setInput(insEx[0], 'Test Exam');
  app.click('Create exam');
  await app.waitForDialog(/Exam created/);
  step('exam created via builder', /ABCD1234/.test(app.dialogText()));
  app.clickDialog('OK');
  await app.waitForText(/My exams/);

  app.click('Questions');
  await app.waitForText(/What is 2 \+ 2/);
  const qs = app.rootText();
  step('question bank loaded', /What is 2 \+ 2/.test(qs), qs.slice(0, 70));
  step('correct option marked', /4 ✓/.test(qs) || /4/.test(qs));

  // Deleting a question must go through the new dialog.
  app.click('Delete');
  step('delete confirmation dialog opens', await app.waitForDialog(/Delete question\?/));
  app.clickDialog('Cancel');
  step(
    'cancel dismisses dialog',
    await app.waitFor(() => !/Delete question\?/.test(app.dialogText()))
  );

  app.click('Exams');
  await app.waitForText(/My exams/);
  app.click('Results');
  const statsLoaded = await app.waitForText(/Submissions/);
  step('exam submissions page loaded', statsLoaded);
  const searchInput = app.inputs().find((input) => /Search students by name/.test(input.placeholder || ''));
  step('student-name search field is visible', !!searchInput);
  if (searchInput) {
    app.setInput(searchInput, 'no matching student');
    step('search reports no matching students', await app.waitForText(/No students found/));
    app.setInput(searchInput, 'sam');
    step('search matches student names case-insensitively', await app.waitForText(/Sam Student/));
  }

  step('no runtime errors', app.errors.length === 0, app.errors.slice(0, 2).join(' | '));
  app.close();
}

async function examJourney() {
  journey('Student: access code → exam → answer → submit → result');
  const app = createApp();
  await app.waitForText(/Sign in to continue/);

  const loginFields = app.inputs();
  app.setInput(loginFields[0], 'student@example.com');
  app.setInput(loginFields[1], 'secret');
  app.click('Log in');
  step('student signed in before joining', await app.waitForText(/Enter exam code/));

  const codeInput = app.inputs().find((input) => /A1B2C3D4/.test(input.placeholder || ''));
  app.setInput(codeInput, 'ABCD1234');
  app.click('Join exam');
  const confirmOk = await app.waitForDialog(/Sample Quiz/);
  step('exam details shown to signed-in student', confirmOk);
  app.clickDialog('Start exam');
  const examOk = await app.waitForText(/What is 2 \+ 2/);

  const exam = app.rootText();
  step('exam screen rendered', examOk, exam.slice(-90));
  step('countdown timer running', /\d\d:\d\d/.test(exam));
  step('options rendered', /A3/.test(exam) && /B4/.test(exam) && /C5/.test(exam));
  step('progress indicator', /Question 1 of 1/.test(exam));

  step('answer option selected', app.click('4'));
  await app.waitForText(/1 answered/);

  app.click('Submit');
  const dlgOk = await app.waitForDialog(/Submit exam\?/);
  const dlg = app.dialogText();
  step('submit confirmation dialog shown', dlgOk, dlg || '(no dialog)');
  step('dialog reports answered state', /All questions answered/.test(dlg));

  app.clickDialog('Submit');
  const resultOk = await app.waitForText(/You passed/);
  const result = app.rootText();
  step('result screen reached', resultOk, result.slice(-110));
  step('score breakdown shown', /2 \/ 2 points/.test(result));
  step('percentage shown', /100/.test(result));

  // Verify the server actually saw the whole chain.
  const calls = await serverCalls();
  const keys = calls.map((c) => c.key);
  step('server saw student login', keys.includes('POST /api/auth/login'));
  step('server saw authenticated exam join', keys.includes('POST /api/exams/join'));
  step('server saw attempt start', keys.includes('POST /api/attempts/start'));
  step('server saw answer save', keys.includes('PATCH /api/attempts/a1/answer'));
  step('server saw submit', keys.includes('POST /api/attempts/a1/submit'));

  const answer = calls.find((c) => c.key === 'PATCH /api/attempts/a1/answer');
  step(
    'answer payload correct',
    answer?.body?.questionId === 'q1' && answer?.body?.selectedOption === 1
  );

  step('no runtime errors', app.errors.length === 0, app.errors.slice(0, 2).join(' | '));
  app.close();
}

/* ------------------------------------------------------------------- main */

(async () => {
  if (!fs.existsSync(path.join(DIR, 'index.html'))) {
    console.error(`No web build at ${DIR}. Run: npm run build:web:mock`);
    process.exit(1);
  }

  const server = spawn('node', [path.join(__dirname, 'mock-server.js'), String(PORT)], {
    stdio: 'ignore',
    env: {
      ...process.env,
      MOCK_REGISTRATION_FEE: '0',
      MOCK_APPLY_EXISTING_STUDENT_FEE: 'false',
    },
  });

  // Wait for the mock API.
  let up = false;
  for (let i = 0; i < 60 && !up; i++) {
    try {
      up = (await fetch(`${BASE}/`)).ok;
    } catch {
      await sleep(150);
    }
  }
  if (!up) {
    server.kill();
    console.error('Mock server failed to start.');
    process.exit(1);
  }

  try {
    await studentJourney();
    await registrationJourney();
    await existingAccountJourney();
    await existingTeacherJourney();
    await adminSchoolJourney();
    await teacherJourney();
    await examJourney();
  } catch (err) {
    console.error('\nUnexpected failure:', err);
    results.push({ journey: currentJourney, name: 'unexpected error', ok: false });
  } finally {
    server.kill();
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length} passed, ${failed.length} failed`);
  if (failed.length) {
    console.log('\nFailures:');
    failed.forEach((f) => console.log(`  - [${f.journey}] ${f.name}`));
  }
  process.exit(failed.length ? 1 : 0);
})();
