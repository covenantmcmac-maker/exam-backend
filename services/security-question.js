const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const User = require('../models/User');
const SecurityQuestion = require('../models/SecurityQuestion');
const { setUserPassword } = require('./account-security');

const QUESTIONS = [
  "What is your mother's maiden name?",
  'In which town was your mother born?',
  'What was your childhood nickname?',
  'What was the name of your primary school?',
  'What was the name of your first pet?',
  'Who was your favourite childhood teacher?'
];
const MAX_GUESSES = 5;
const WINDOW_MS = 24 * 60 * 60 * 1000;

// Capitals and extra spaces should not lock anyone out.
const normalise = (answer) => String(answer || '').trim().replace(/\s+/g, ' ').toLowerCase();

/** Same lookup as login: email, or matric number. */
function findUser(identifier) {
  const value = String(identifier || '').trim();
  if (!value) return null;
  return User.findOne(value.includes('@')
    ? { email: value.toLowerCase() }
    : { matricNumber: value.toUpperCase() });
}

// Admin accounts cannot be recovered with a guessable answer.
async function findRecord(user) {
  if (!user || user.role === 'admin') return null;
  return SecurityQuestion.findOne({ user: user._id });
}

async function saveQuestion(userId, question, answer) {
  const record = await SecurityQuestion.findOne({ user: userId })
    || new SecurityQuestion({ user: userId });
  record.question = question;
  record.answerHash = await bcrypt.hash(normalise(answer), 10);
  record.attempts = 0;
  await record.save();
}

/** "Tunde Ade Bello" becomes "Tunde B." — enough to recognise, little to leak. */
function shortName(name) {
  const parts = String(name || '').trim().split(/\s+/);
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.` : parts[0];
}

/** null when there is no such account. Admins get no name and no question. */
async function searchAccount(identifier) {
  const user = await findUser(identifier);
  if (!user) return null;
  if (user.role === 'admin') return { name: null, question: null };
  const record = await findRecord(user);
  return { name: shortName(user.name), question: record?.question || null };
}

/** True if the answer was right and the password has been changed. */
async function resetWithAnswer(identifier, answer, newPassword) {
  const user = await findUser(identifier);
  const found = await findRecord(user);
  if (!found) return false;

  const now = Date.now();
  if (!found.windowStart || now - new Date(found.windowStart).getTime() > WINDOW_MS) {
    found.windowStart = new Date(now);
    found.attempts = 0;
    await found.save();
  }
  // Count the guess first, atomically, so parallel requests cannot dodge the cap.
  const record = await SecurityQuestion.findOneAndUpdate(
    { user: user._id, attempts: { $lt: MAX_GUESSES } },
    { $inc: { attempts: 1 } },
    { new: true }
  );
  if (!record || !(await bcrypt.compare(normalise(answer), record.answerHash))) return false;

  record.attempts = 0;
  await record.save();
  // Sign out every device that was already logged in.
  user.sessionsValidAfter = new Date();
  await setUserPassword(user, newPassword, { mustChangePassword: false });
  return true;
}

module.exports = { QUESTIONS, normalise, saveQuestion, searchAccount, resetWithAnswer };
