/**
 * Boots the real Express app with the in-memory mongoose stand-in injected.
 * Used by route-level tests. Optional seed variables create the same kind of
 * pre-existing admin and legacy student records a production database has.
 */
const mongoosePath = require.resolve('mongoose');
const { stub } = require('./stub-mongoose');
require.cache[mongoosePath] = {
  id: mongoosePath,
  filename: mongoosePath,
  loaded: true,
  exports: stub,
};

async function boot() {
  const School = require('../models/School');
  const User = require('../models/User');

  if (process.env.STUB_SEED_SCHOOL === 'true') {
    await new School({
      _id: '000000000000000000000001',
      name: 'Test University',
      normalizedName: 'test university',
      isActive: true,
    }).save();
  }

  if (process.env.STUB_ADMIN_EMAIL) {
    await new User({
      name: process.env.STUB_ADMIN_NAME || 'Test Admin',
      email: process.env.STUB_ADMIN_EMAIL,
      password: process.env.STUB_ADMIN_PASSWORD || 'secret123',
      role: 'admin',
    }).save();
  }

  if (process.env.STUB_INCOMPLETE_STUDENT_EMAIL) {
    await new User({
      name: process.env.STUB_INCOMPLETE_STUDENT_NAME || 'Legacy Student',
      email: process.env.STUB_INCOMPLETE_STUDENT_EMAIL,
      password: process.env.STUB_INCOMPLETE_STUDENT_PASSWORD || 'secret123',
      role: 'student',
    }).save();
  }

  require('../server');
}

boot().catch((error) => {
  console.error('Could not start the stub-backed API:', error);
  process.exitCode = 1;
});
