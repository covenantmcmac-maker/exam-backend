const crypto = require('crypto');
const User = require('../models/User');
const PasswordReset = require('../models/PasswordReset');
const { sendEmail } = require('./mailer');
const { setUserPassword } = require('./account-security');

const CODE_LIFETIME_MS = 15 * 60 * 1000;
const RESEND_WAIT_MS = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_CODES_PER_DAY = 5;
const MAX_GUESSES = 5;

const hashCode = (userId, code) =>
  crypto.createHmac('sha256', process.env.JWT_SECRET).update(`${userId}:${code}`).digest('hex');

/** Same lookup as login: email, or matric number. */
function findUser(identifier) {
  const value = String(identifier || '').trim();
  if (!value) return null;
  return User.findOne(value.includes('@')
    ? { email: value.toLowerCase() }
    : { matricNumber: value.toUpperCase() });
}

async function sendResetCode(identifier) {
  const user = await findUser(identifier);
  if (!user) return;

  const now = Date.now();
  const record = await PasswordReset.findOne({ user: user._id })
    || new PasswordReset({ user: user._id });
  if (record.sentAt && now - new Date(record.sentAt).getTime() < RESEND_WAIT_MS) return;
  if (!record.windowStart || now - new Date(record.windowStart).getTime() > DAY_MS) {
    record.windowStart = new Date(now);
    record.sentCount = 0;
  }
  if (record.sentCount >= MAX_CODES_PER_DAY) return;

  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  record.codeHash = hashCode(user._id, code);
  record.expiresAt = new Date(now + CODE_LIFETIME_MS);
  record.attempts = 0;
  record.sentAt = new Date(now);
  record.sentCount += 1;
  await record.save();

  await sendEmail({
    to: user.email,
    name: user.name,
    subject: 'Your password reset code',
    text: `Hello ${user.name},\n\nYour password reset code is ${code}. It expires in 15 minutes.\n\n`
      + 'If you did not ask for this, ignore this email. Your password has not changed.'
  });
}

/** True if the code was right and the password has been changed. */
async function resetWithCode(identifier, code, newPassword) {
  const user = await findUser(identifier);
  if (!user) return false;

  // Count the guess first, atomically, so parallel requests cannot dodge the cap.
  const record = await PasswordReset.findOneAndUpdate(
    { user: user._id, attempts: { $lt: MAX_GUESSES } },
    { $inc: { attempts: 1 } },
    { new: true }
  );
  if (!record || !record.codeHash || new Date(record.expiresAt).getTime() < Date.now()) return false;

  const given = Buffer.from(hashCode(user._id, String(code || '').trim()));
  const expected = Buffer.from(record.codeHash);
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return false;

  // Spend the code, keeping the daily count.
  record.codeHash = '';
  await record.save();

  // Sign out every device that was already logged in.
  user.sessionsValidAfter = new Date();
  await setUserPassword(user, newPassword, { mustChangePassword: false });
  return true;
}

module.exports = { sendResetCode, resetWithCode };
