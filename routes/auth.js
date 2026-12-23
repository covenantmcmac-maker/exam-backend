const router = require('express').Router();
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const User = require('../models/User');
const School = require('../models/School');
const {
  auth,
  authAllowIncomplete,
  isProfileComplete,
  isAwaitingApproval,
  APPROVAL_PENDING,
} = require('../middleware/auth');
const {
  buildRegistrationPaymentRequiredPayload,
  getRegistrationRequirement,
} = require('../services/registration-access');
const { markPasswordModified } = require('../services/account-security');
const SecurityQuestion = require('../models/SecurityQuestion');
const {
  QUESTIONS,
  normalise,
  saveQuestion,
  searchAccount,
  resetWithAnswer,
} = require('../services/security-question');
const { allowLookup } = require('../services/lookup-limit');

function signToken(user, expiresIn = '7d') {
  return jwt.sign(
    { id: user._id },
    process.env.JWT_SECRET,
    { expiresIn }
  );
}

function serializeUser(user, guestSession = false) {
  const school = user.school;
  return {
    id: user._id,
    name: user.name,
    email: user.email,
    role: user.role,
    school: school && school.name
      ? { _id: school._id, name: school.name }
      : school?.toString(),
    matricNumber: user.matricNumber,
    profileComplete: guestSession || isProfileComplete(user),
    // 'free' when an admin waived this student's registration fee.
    accessType: user.accessType || 'paid',
    mustChangePassword: Boolean(user.mustChangePassword),
    createdAt: user.createdAt,
  };
}

// REGISTER
router.post('/register', async (req, res) => {
  try {
    const { name, email, password, schoolId } = req.body;
    const role = req.body.role || 'student';
    const matricNumber = (req.body.matricNumber || '').toString().trim().toUpperCase();

    if (!name || !email || !password) {
      return res.status(400).json({ message: 'Please fill all fields' });
    }
    if (typeof password !== 'string' || password.length < 6) {
      return res.status(400).json({ message: 'Password must be at least 6 characters' });
    }
    if (!['student', 'teacher'].includes(role)) {
      return res.status(400).json({ message: 'Choose Student or Teacher' });
    }
    if (!schoolId || !mongoose.Types.ObjectId.isValid(schoolId)) {
      return res.status(400).json({ message: 'Please select a school' });
    }
    if (role === 'student' && !matricNumber) {
      return res.status(400).json({ message: 'Matric number is required for students' });
    }

    const school = await School.findOne({ _id: schoolId, isActive: true });
    if (!school) {
      return res.status(400).json({ message: 'Select an active school from the list' });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    if (await User.findOne({ email: normalizedEmail })) {
      return res.status(400).json({ message: 'Email already registered' });
    }
    if (role === 'student' && await User.findOne({ matricNumber })) {
      return res.status(400).json({ message: 'Matric number is already registered' });
    }

    const user = new User({
      name: String(name).trim(),
      email: normalizedEmail,
      password,
      role,
      school: school._id,
      ...(role === 'student' ? { matricNumber } : { teacherStatus: 'pending' }),
      mustChangePassword: false,
    });
    await user.save();
    await user.populate('school', 'name');

    if (isAwaitingApproval(user)) {
      return res.status(403).json({
        ...APPROVAL_PENDING,
        message: 'Account created. An admin must approve your teacher account before you can sign in.'
      });
    }

    const registrationRequirement = await getRegistrationRequirement(user);
    if (registrationRequirement.required) {
      return res.status(402).json(
        await buildRegistrationPaymentRequiredPayload(
          user,
          registrationRequirement,
          'Account created. Complete the one-time registration payment before you sign in.'
        )
      );
    }

    const token = signToken(user);

    res.status(201).json({
      message: 'Account created successfully',
      token,
      user: serializeUser(user)
    });
  } catch (error) {
    if (error.code === 11000) {
      const field = Object.keys(error.keyPattern || {})[0];
      return res.status(400).json({
        message: field === 'matricNumber'
          ? 'Matric number is already registered'
          : 'Email or matric number is already registered'
      });
    }
    console.error('Register error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// LOGIN — preserve email sign-in and allow students to use their unique matric number.
router.post('/login', async (req, res) => {
  try {
    const rawIdentifier = (req.body.identifier || req.body.email || '').toString().trim();
    const { password } = req.body;

    if (!rawIdentifier || !password) {
      return res.status(400).json({ message: 'Please enter your email or matric number and password' });
    }

    const lookup = rawIdentifier.includes('@')
      ? { email: rawIdentifier.toLowerCase() }
      : { matricNumber: rawIdentifier.toUpperCase() };
    const user = await User.findOne(lookup).populate('school', 'name');
    if (!user || !await user.comparePassword(password)) {
      return res.status(401).json({ message: 'Invalid email/matric number or password' });
    }

    if (isAwaitingApproval(user)) {
      return res.status(403).json(APPROVAL_PENDING);
    }

    const registrationRequirement = await getRegistrationRequirement(user);
    if (registrationRequirement.required) {
      return res.status(402).json(
        await buildRegistrationPaymentRequiredPayload(
          user,
          registrationRequirement,
          'Complete the one-time registration payment before you sign in.'
        )
      );
    }

    const token = signToken(user);

    res.json({
      message: 'Login successful',
      token,
      user: serializeUser(user)
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ message: 'Server error' });
  }
});

// GET CURRENT USER — allow legacy accounts to retrieve their completion status.
router.get('/me', authAllowIncomplete, async (req, res) => {
  try {
    const user = await User.findById(req.user._id).populate('school', 'name');
    res.json({ user: user ? serializeUser(user, req.isGuestSession) : null });
  } catch (error) {
    res.status(500).json({ message: 'Server error' });
  }
});

// COMPLETE MISSING PROFILE FIELDS ON THE SIGNED-IN ACCOUNT.
router.patch('/complete-profile', authAllowIncomplete, async (req, res) => {
  try {
    const user = await User.findById(req.user._id);
    if (!user) return res.status(404).json({ message: 'User not found' });

    const needsSchool = !user.school;
    const needsMatricNumber = user.role === 'student' && !user.matricNumber?.trim();
    if (!needsSchool && !needsMatricNumber) {
      return res.status(400).json({ message: 'Your profile is already complete' });
    }

    if (needsSchool) {
      const schoolId = req.body.schoolId;
      if (!schoolId || !mongoose.Types.ObjectId.isValid(schoolId)) {
        return res.status(400).json({ message: 'Please select a school' });
      }
      const school = await School.findOne({ _id: schoolId, isActive: true });
      if (!school) {
        return res.status(400).json({ message: 'Select an active school from the list' });
      }
      user.school = school._id;
    }

    if (needsMatricNumber) {
      const matricNumber = (req.body.matricNumber || '').toString().trim().toUpperCase();
      if (!matricNumber) {
        return res.status(400).json({ message: 'Matric number is required for students' });
      }
      if (await User.findOne({ matricNumber })) {
        return res.status(400).json({ message: 'Matric number is already registered' });
      }
      user.matricNumber = matricNumber;
    }

    await user.save();
    await user.populate('school', 'name');
    res.json({ message: 'Profile completed', user: serializeUser(user) });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(400).json({ message: 'Matric number is already registered' });
    }
    console.error('Complete profile error:', error);
    res.status(500).json({ message: 'Could not complete profile' });
  }
});

// GUEST REGISTER (removed)
router.post('/guest-register', async (req, res) => {
  res.status(410).json({
    message: 'Guest exam joining has been removed. Please sign in or create an account first.'
  });
});

// SECURITY QUESTION — view or set your own.
router.get('/security-question', auth, async (req, res) => {
  try {
    const record = await SecurityQuestion.findOne({ user: req.user._id });
    res.json({ question: record?.question || null, options: QUESTIONS });
  } catch (error) {
    res.status(500).json({ message: 'Could not load your security question' });
  }
});

router.put('/security-question', auth, async (req, res) => {
  try {
    const { question, answer, currentPassword } = req.body;
    if (req.user.role === 'admin') {
      return res.status(400).json({ message: 'Admin accounts cannot use a security question' });
    }
    if (!QUESTIONS.includes(question)) {
      return res.status(400).json({ message: 'Choose a question from the list' });
    }
    if (normalise(answer).length < 3) {
      return res.status(400).json({ message: 'The answer must be at least 3 characters' });
    }
    // So someone using an unlocked phone cannot plant their own answer.
    const user = await User.findById(req.user._id);
    if (!currentPassword || !(await user.comparePassword(currentPassword))) {
      return res.status(400).json({ message: 'Current password is incorrect' });
    }
    await saveQuestion(user._id, question, answer);
    res.json({ message: 'Security question saved' });
  } catch (error) {
    console.error('Security question error:', error);
    res.status(500).json({ message: 'Could not save your security question' });
  }
});

// FORGOT PASSWORD — answer your security question.
router.post('/recovery-question', async (req, res) => {
  try {
    const identifier = String(req.body.identifier || '').trim();
    if (!identifier) {
      return res.status(400).json({ message: 'Enter your email or matric number' });
    }
    if (!allowLookup(req)) {
      return res.status(429).json({ message: 'Too many searches. Wait 10 minutes and try again.' });
    }
    const account = await searchAccount(identifier);
    if (!account) {
      return res.status(404).json({ message: 'No account found. Check your matric number or email.' });
    }
    res.json(account);
  } catch (error) {
    res.status(500).json({ message: 'Could not search for the account' });
  }
});

router.post('/reset-password', async (req, res) => {
  try {
    const { identifier, answer, newPassword } = req.body;
    if (!identifier || !answer || !newPassword) {
      return res.status(400).json({ message: 'Enter your answer and a new password' });
    }
    if (typeof newPassword !== 'string' || newPassword.length < 6 || newPassword === '123456') {
      return res.status(400).json({ message: 'Use at least 6 characters, and not 123456' });
    }
    if (!(await resetWithAnswer(identifier, answer, newPassword))) {
      return res.status(400).json({
        message: 'That did not work. Check your answer, or contact the admin. '
          + 'After 5 wrong answers you have to wait 24 hours.'
      });
    }
    res.json({ message: 'Password changed. You can now sign in.' });
  } catch (error) {
    console.error('Reset password error:', error);
    res.status(500).json({ message: 'Could not reset the password' });
  }
});

// Heartbeat while the app is open; the auth middleware records the visit.
router.post('/ping', auth, (req, res) => res.status(204).end());

// CHANGE PASSWORD
router.patch('/change-password', auth, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;

    if (!currentPassword || !newPassword) {
      return res.status(400).json({ message: 'Current password and new password are required' });
    }

    if (newPassword.length < 6) {
      return res.status(400).json({ message: 'New password must be at least 6 characters' });
    }

    if (newPassword === currentPassword || newPassword === '123456') {
      return res.status(400).json({ message: 'Choose a new password that is different and not 123456' });
    }

    const user = await User.findById(req.user._id);
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    const isMatch = await user.comparePassword(currentPassword);
    if (!isMatch) {
      return res.status(401).json({ message: 'Current password is incorrect' });
    }

    user.password = newPassword;
    user.mustChangePassword = false;
    markPasswordModified(user);
    await user.save();

    res.json({ message: 'Password changed successfully' });
  } catch (error) {
    console.error('Change password error:', error);
    res.status(500).json({ message: 'Error changing password' });
  }
});

module.exports = router;
