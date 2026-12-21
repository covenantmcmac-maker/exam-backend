const crypto = require('crypto');

// No look-alike characters (0/o, 1/l/i): admins read these out to students.
const PASSWORD_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

function generateTemporaryPassword(length = 8) {
  return Array.from(
    { length },
    () => PASSWORD_ALPHABET[crypto.randomInt(PASSWORD_ALPHABET.length)]
  ).join('');
}

function markPasswordModified(user) {
  if (!user) return;
  if (typeof user.markModified === 'function') {
    user.markModified('password');
    return;
  }
  if (user._modified && typeof user._modified.add === 'function') {
    user._modified.add('password');
  }
}

async function setUserPassword(user, password, { mustChangePassword } = {}) {
  user.password = password;
  markPasswordModified(user);
  if (mustChangePassword !== undefined) {
    user.mustChangePassword = mustChangePassword;
  }
  await user.save();
  return user;
}

module.exports = {
  generateTemporaryPassword,
  markPasswordModified,
  setUserPassword,
};
