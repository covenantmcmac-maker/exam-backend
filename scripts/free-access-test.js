/**
 * Regression tests for per-student free access ("Make free" in the admin
 * Users tab).
 *
 * The admin toggle sets User.accessType = 'free'. A free student must:
 *   • never be blocked by the registration fee at register/login
 *   • never be blocked by the entry fee on a paid past paper
 * while a student on 'paid' is still asked to pay, so the toggle cannot
 * accidentally hand out free exams to everyone.
 *
 * Boots the real Express app against the in-memory mongoose stand-in, with no
 * Paystack key (dev mode) so fees are real but no gateway is needed.
 *
 * Run: node scripts/free-access-test.js
 */
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');

let passed = 0;
let failed = 0;
function check(name, cond, detail = '') {
  if (cond) {
    passed++;
    console.log(`  \u001b[32m✓\u001b[0m ${name}`);
  } else {
    failed++;
    console.log(`  \u001b[31m✗\u001b[0m ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const PORT = 5188;

function req(method, urlPath, { token, body } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const r = http.request(
      {
        host: '127.0.0.1',
        port: PORT,
        path: urlPath,
        method,
        headers: {
          ...(payload
            ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
            : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      },
      (res) => {
        let data = '';
        res.on('data', (c) => (data += c));
        res.on('end', () => {
          let parsed = null;
          try {
            parsed = JSON.parse(data);
          } catch {
            parsed = data;
          }
          resolve({ status: res.statusCode, body: parsed });
        });
      }
    );
    r.on('error', reject);
    if (payload) r.write(payload);
    r.end();
  });
}

function waitForServer(tries = 100) {
  return new Promise((resolve, reject) => {
    const tick = () => {
      req('GET', '/')
        .then(() => resolve())
        .catch(() => (tries-- > 0 ? setTimeout(tick, 100) : reject(new Error('server timeout'))));
    };
    tick();
  });
}

async function main() {
  const env = {
    ...process.env,
    PORT: String(PORT),
    MONGODB_URI: 'mongodb://stub/free-access-test',
    JWT_SECRET: 'test-secret',
    NODE_ENV: 'test',
    PAYSTACK_SECRET_KEY: '',
    STUB_SEED_SCHOOL: 'true',
    STUB_ADMIN_EMAIL: 'admin@free.test',
    STUB_ADMIN_NAME: 'Admin',
    STUB_ADMIN_PASSWORD: 'secret123',
    DEFAULT_ENTRY_FEE: '300',
    DEFAULT_REVIEW_FEE: '500',
    // Keep the registration fee path exercisable.
    STUDENT_REGISTRATION_FEE: '2000',
  };

  const server = spawn(process.execPath, [path.join(__dirname, 'run-with-stub.js')], {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverLog = '';
  server.stdout.on('data', (d) => (serverLog += d));
  server.stderr.on('data', (d) => (serverLog += d));

  try {
    await waitForServer();

    // ── An admin exists to flip the flag.
    const adminLogin = await req('POST', '/api/auth/login', {
      body: { email: 'admin@free.test', password: 'secret123' },
    });
    const schools = await req('GET', '/api/schools');
    const schoolId = schools.body.schools?.[0]?._id;
    const adminTok = adminLogin.body?.token;
    check('preconfigured admin can sign in', adminLogin.status === 200 && Boolean(adminTok));

    // ── Two students are created while the fee is still 0, exactly like the
    // real platform where existing students predate the fee.
    const paidReg = await req('POST', '/api/auth/register', {
      body: { name: 'Paid Student', email: 'paid@free.test', password: 'secret123', role: 'student', schoolId, matricNumber: 'PAID-001' },
    });
    const paidToken = paidReg.body?.token;
    check('a student can register while the fee is off', Boolean(paidToken), JSON.stringify(paidReg.body));

    const freeReg = await req('POST', '/api/auth/register', {
      body: { name: 'Free Student', email: 'free@free.test', password: 'secret123', role: 'student', schoolId, matricNumber: 'FREE-001' },
    });
    check('the second student registers too', Boolean(freeReg.body?.token));

    // ── Turn the registration fee ON, so it is a live paywall.
    const cfg = await req('PATCH', '/api/admin/config', {
      token: adminTok,
      body: { studentRegistrationFee: 2000 },
    });
    check('admin can enable the student registration fee', cfg.status === 200, JSON.stringify(cfg.body));
    check(
      'public config reports the registration fee as active',
      (await req('GET', '/api/config')).body?.studentRegistrationFeeActive === true
    );

    // ── The fee now applies to existing students who have not paid it.
    const paidLoginBlocked = await req('POST', '/api/auth/login', {
      body: { email: 'paid@free.test', password: 'secret123' },
    });
    check(
      'the registration fee applies to an unpaid "paid" student',
      paidLoginBlocked.status === 402 && paidLoginBlocked.body?.paymentRequired === true,
      JSON.stringify(paidLoginBlocked.body)
    );

    const users = await req('GET', '/api/admin/users?search=free%40free.test', { token: adminTok });
    const freeUser = users.body?.users?.[0];
    check('free-student account exists for the admin to toggle', Boolean(freeUser));

    const grant = await req('PATCH', `/api/admin/users/${freeUser?._id}/access`, {
      token: adminTok,
      body: { accessType: 'free' },
    });
    check('admin can mark a student free', grant.status === 200 && grant.body?.user?.accessType === 'free',
      JSON.stringify(grant.body));

    const freeLogin = await req('POST', '/api/auth/login', {
      body: { email: 'free@free.test', password: 'secret123' },
    });
    check(
      'a free student signs in without paying the registration fee',
      freeLogin.status === 200 && freeLogin.body?.token,
      JSON.stringify(freeLogin.body)
    );
    check(
      'the signed-in payload carries accessType=free',
      freeLogin.body?.user?.accessType === 'free',
      JSON.stringify(freeLogin.body?.user)
    );

    const paidLogin = await req('POST', '/api/auth/login', {
      body: { email: 'paid@free.test', password: 'secret123' },
    });
    check(
      'a paid student is still stopped at login until the fee is paid',
      paidLogin.status === 402,
      JSON.stringify(paidLogin.body)
    );

    // ── Entry fee: an admin publishes a paid past paper.
    const created = await req('POST', '/api/exams', {
      token: adminTok,
      body: {
        title: 'Biology 2022',
        subject: 'Biology',
        year: 2022,
        source: 'past',
        pricing: { entryFee: 300, reviewFee: 500 },
        settings: { isPublished: true, duration: 60 },
        questions: [],
      },
    });
    const examId = created.body?.exam?._id;
    check('admin created a paid past paper', created.status === 201 && Boolean(examId),
      JSON.stringify(created.body).slice(0, 300));

    // A paid student who has not paid entry is blocked from /start.
    if (paidToken) {
      const blocked = await req('POST', '/api/attempts/start', {
        token: paidToken,
        body: { examId },
      });
      check('a paid student is blocked by the entry fee', blocked.status === 402,
        JSON.stringify(blocked.body).slice(0, 200));
    } else {
      check('a paid student is blocked by the entry fee', false, 'no token for paid student');
    }

    // Free access covers REGISTRATION ONLY: a free student must still pay the
    // entry fee for a paid past paper, exactly like everyone else.
    const freeStart = await req('POST', '/api/attempts/start', {
      token: freeLogin.body?.token,
      body: { examId },
    });
    check(
      'a free student STILL pays the entry fee (free = registration only)',
      freeStart.status === 402,
      `status ${freeStart.status}`
    );

    const freeTake = await req('GET', `/api/exams/${examId}/take`, { token: freeLogin.body?.token });
    check(
      'a free student cannot open a paid paper without paying entry',
      freeTake.status === 402,
      `status ${freeTake.status}`
    );

    const paidTake = paidToken
      ? await req('GET', `/api/exams/${examId}/take`, { token: paidToken })
      : { status: null };
    check('a paid student cannot open it without paying', paidTake.status === 402,
      `status ${paidTake.status}`);

    // The past-papers library must not show a free student as having bought it.
    const library = await req('GET', '/api/exams/past', { token: freeLogin.body?.token });
    const paper = (library.body?.exams || []).find((e) => e._id === examId);
    check(
      'the library does not mark a paper purchased just because the student is free',
      library.status === 200 && paper?.purchasedEntry === false && paper?.startable === false,
      JSON.stringify(paper).slice(0, 300)
    );

    // ── Registration stays covered after all that: still no fee on login.
    const freeRelogin = await req('POST', '/api/auth/login', {
      body: { email: 'free@free.test', password: 'secret123' },
    });
    check(
      'free access still waives the registration fee on later logins',
      freeRelogin.status === 200 && freeRelogin.body?.token,
      JSON.stringify(freeRelogin.body).slice(0, 200)
    );

    // ── Revoking free access restores the registration paywall.
    await req('PATCH', `/api/admin/users/${freeUser?._id}/access`, {
      token: adminTok,
      body: { accessType: 'paid' },
    });
    const revoked = await req('POST', '/api/auth/login', {
      body: { email: 'free@free.test', password: 'secret123' },
    });
    check('moving the student back to paid re-imposes the registration fee',
      revoked.status === 402, `status ${revoked.status}`);
  } catch (err) {
    console.error('\nUnexpected failure:', err);
    console.error(serverLog.slice(-1500));
    failed++;
  } finally {
    server.kill();
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main();
