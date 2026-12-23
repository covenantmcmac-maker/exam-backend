const router = require('express').Router();
const User = require('../models/User');
const Exam = require('../models/Exam');
const ExamAttempt = require('../models/ExamAttempt');
const Question = require('../models/Question');
const Payment = require('../models/Payment');
const School = require('../models/School');
const SecurityQuestion = require('../models/SecurityQuestion');
const { auth, authorize } = require('../middleware/auth');
const { generateTemporaryPassword, setUserPassword } = require('../services/account-security');
const { getPlatformConfig, sanitizePlatformConfig, updatePlatformConfig } = require('../services/platform-config');

// ========================
// SCHOOL MANAGEMENT
// ========================
router.get('/schools', auth, authorize('admin'), async (req, res) => {
  try {
    const schools = await School.find().sort({ name: 1 });
    res.json({ schools });
  } catch (error) {
    res.status(500).json({ message: 'Error fetching schools' });
  }
});

router.post('/schools', auth, authorize('admin'), async (req, res) => {
  try {
    const name = (req.body.name || '').toString().trim();
    if (!name) return res.status(400).json({ message: 'School name is required' });

    const school = await School.create({ name, normalizedName: name.toLowerCase() });
    res.status(201).json({ message: 'School added', school });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ message: 'A school with that name already exists' });
    }
    if (error.name === 'ValidationError') {
      return res.status(400).json({ message: error.message });
    }
    res.status(500).json({ message: 'Error adding school' });
  }
});

// Add many schools at once. Existing ones are left untouched.
router.post('/schools/bulk', auth, authorize('admin'), async (req, res) => {
  try {
    const { names } = req.body;
    if (!Array.isArray(names) || names.some(n => typeof n !== 'string')) {
      return res.status(400).json({ message: 'Send a list of school names' });
    }
    const tidy = names.map(n => n.trim().replace(/\s+/g, ' ')).filter(Boolean);
    if (tidy.length === 0) return res.status(400).json({ message: 'Enter at least one school name' });
    if (tidy.length > 500) return res.status(400).json({ message: 'Add up to 500 schools at a time' });

    const key = name => name.trim().replace(/\s+/g, ' ').toLowerCase();
    const known = new Set((await School.find()).map(s => key(s.name)));
    const added = [];
    const skipped = [];
    const invalid = [];

    for (const name of tidy) {
      if (name.length > 120) {
        invalid.push(name);
      } else if (known.has(key(name))) {
        skipped.push(name);
      } else {
        known.add(key(name));
        try {
          await School.create({ name, normalizedName: name.toLowerCase() });
          added.push(name);
        } catch (error) {
          if (error.code !== 11000) throw error;
          skipped.push(name);
        }
      }
    }
    res.json({ added, skipped, invalid });
  } catch (error) {
    console.error('Bulk school error:', error);
    res.status(500).json({ message: 'Error adding schools. Some may have been added; try again.' });
  }
});

router.patch('/schools/:id', auth, authorize('admin'), async (req, res) => {
  try {
    const update = {};
    if (req.body.name !== undefined) {
      if (typeof req.body.name !== 'string') {
        return res.status(400).json({ message: 'School name must be text' });
      }
      const name = req.body.name.trim();
      if (!name) return res.status(400).json({ message: 'School name is required' });
      update.name = name;
      update.normalizedName = name.toLowerCase();
    }
    if (req.body.isActive !== undefined) {
      if (typeof req.body.isActive !== 'boolean') {
        return res.status(400).json({ message: 'isActive must be a boolean' });
      }
      update.isActive = req.body.isActive;
    }
    if (Object.keys(update).length === 0) {
      return res.status(400).json({ message: 'Provide a school name or active status' });
    }

    const school = await School.findByIdAndUpdate(req.params.id, update, {
      new: true,
      runValidators: true,
    });
    if (!school) return res.status(404).json({ message: 'School not found' });
    res.json({ message: 'School updated', school });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ message: 'A school with that name already exists' });
    }
    if (error.name === 'ValidationError') {
      return res.status(400).json({ message: error.message });
    }
    res.status(500).json({ message: 'Error updating school' });
  }
});

// ========================
// GET DASHBOARD STATS
// ========================
router.get('/stats', auth, authorize('admin'), async (req, res) => {
  try {
    const totalUsers = await User.countDocuments();
    const pendingTeachers = await User.countDocuments({ role: 'teacher', teacherStatus: 'pending' });
    const totalTeachers = await User.countDocuments({ role: 'teacher' });
    const totalStudents = await User.countDocuments({ role: 'student' });
    const totalAdmins = await User.countDocuments({ role: 'admin' });
    const totalExams = await Exam.countDocuments();
    const totalSchools = await School.countDocuments();
    const totalQuestions = await Question.countDocuments();
    // Questions created before the archive feature have no isPastQuestion
    // field; they are active unless they have been explicitly archived.
    const totalActiveQuestions = await Question.countDocuments({
      isPastQuestion: { $ne: true }
    });
    const totalPastQuestions = await Question.countDocuments({ isPastQuestion: true });
    const totalAttempts = await ExamAttempt.countDocuments();
    const completedAttempts = await ExamAttempt.countDocuments({ status: { $ne: 'in-progress' } });

    // Past questions breakdown for quick stats
    const pastByYear = await Question.aggregate([
      { $match: { isPastQuestion: true, pastQuestionYear: { $ne: null } } },
      { $group: { _id: '$pastQuestionYear', count: { $sum: 1 } } },
      { $sort: { _id: -1 } },
      { $limit: 10 }
    ]);

    const pastBySubject = await Question.aggregate([
      { $match: { isPastQuestion: true } },
      { $group: { _id: '$subject', count: { $sum: 1 } } },
      { $sort: { count: -1 } },
      { $limit: 10 }
    ]);

    // Revenue: every paid entry + review fee. Amounts are whole currency units.
    const paidPayments = await Payment.find({ status: 'paid' });
    const totalRevenue = paidPayments.reduce((sum, p) => sum + (p.amount || 0), 0);
    const entryRevenue = paidPayments
      .filter(p => p.purpose === 'entry')
      .reduce((sum, p) => sum + (p.amount || 0), 0);
    const reviewRevenue = paidPayments
      .filter(p => p.purpose === 'review')
      .reduce((sum, p) => sum + (p.amount || 0), 0);
    const registrationRevenue = paidPayments
      .filter(p => p.purpose === 'registration')
      .reduce((sum, p) => sum + (p.amount || 0), 0);

    const platformConfig = sanitizePlatformConfig(await getPlatformConfig());

    res.json({
      totalUsers,
      pendingTeachers,
      totalTeachers,
      totalStudents,
      totalAdmins,
      totalExams,
      totalSchools,
      totalQuestions,
      totalActiveQuestions,
      totalPastQuestions,
      totalAttempts,
      completedAttempts,
      pastByYear,
      pastBySubject,
      registration: platformConfig,
      payments: {
        total: paidPayments.length,
        entryCount: paidPayments.filter(p => p.purpose === 'entry').length,
        reviewCount: paidPayments.filter(p => p.purpose === 'review').length,
        registrationCount: paidPayments.filter(p => p.purpose === 'registration').length,
        totalRevenue,
        entryRevenue,
        reviewRevenue,
        registrationRevenue,
        currency: paidPayments[0]?.currency || 'NGN'
      }
    });
  } catch (error) {
    console.error('Admin stats error:', error);
    res.status(500).json({ message: 'Error fetching stats' });
  }
});

// ========================
// GET / UPDATE PLATFORM REGISTRATION CONFIG
// ========================
router.get('/config', auth, authorize('admin'), async (req, res) => {
  try {
    res.json(sanitizePlatformConfig(await getPlatformConfig()));
  } catch (error) {
    console.error('Admin config error:', error);
    res.status(500).json({ message: 'Error fetching configuration' });
  }
});

router.patch('/config', auth, authorize('admin'), async (req, res) => {
  try {
    const updates = {};

    if (req.body.studentRegistrationFee !== undefined) {
      const fee = Number(req.body.studentRegistrationFee);
      if (!Number.isFinite(fee) || fee < 0) {
        return res.status(400).json({ message: 'Student registration fee must be 0 or greater' });
      }
      updates.studentRegistrationFee = fee;
    }

    if (req.body.applyRegistrationFeeToExistingStudents !== undefined) {
      updates.applyRegistrationFeeToExistingStudents =
        req.body.applyRegistrationFeeToExistingStudents;
    }

    const config = await updatePlatformConfig(updates);
    res.json({
      message: 'Configuration updated successfully',
      config: sanitizePlatformConfig(config),
    });
  } catch (error) {
    console.error('Admin config update error:', error);
    res.status(500).json({ message: 'Error updating configuration' });
  }
});

// ========================
// GET ALL USERS
// ========================
router.get('/users', auth, authorize('admin'), async (req, res) => {
  try {
    const { role, search, sort = 'newest' } = req.query;
    const requestedPage = Number.parseInt(req.query.page, 10);
    const requestedLimit = Number.parseInt(req.query.limit, 10);
    const page = Number.isFinite(requestedPage) && requestedPage > 0 ? requestedPage : 1;
    // Keep individual responses bounded while allowing clients to choose a
    // practical page size. Pagination is always performed after filtering and
    // sorting, so every sort option applies to the complete result set.
    const limit = Number.isFinite(requestedLimit) && requestedLimit > 0
      ? Math.min(requestedLimit, 100)
      : 50;

    const filter = {};
    if (role && role !== 'all') filter.role = role;
    if (typeof search === 'string' && search.trim()) {
      // Admin search is literal rather than regex syntax. Apart from avoiding
      // malformed-pattern errors, this makes names containing punctuation
      // searchable in the same way they are displayed.
      const escapedSearch = search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\$&');
      filter.$or = [
        { name: { $regex: escapedSearch, $options: 'i' } },
        { email: { $regex: escapedSearch, $options: 'i' } }
      ];
    }

    const sortOptions = {
      newest: { createdAt: -1, _id: -1 },
      name_asc: { name: 1, _id: 1 },
      name_desc: { name: -1, _id: -1 },
    };
    const selectedSort = sortOptions[sort] || sortOptions.newest;

    const total = await User.countDocuments(filter);
    let query = User.find(filter).select('-password');
    if (sort === 'name_asc' || sort === 'name_desc') {
      // Case-insensitive collation gives human alphabetical order in MongoDB.
      query = query.collation({ locale: 'en', strength: 2 });
    }
    const users = await query
      .sort(selectedSort)
      .skip((page - 1) * limit)
      .limit(limit);

    res.json({ users, total, pages: Math.ceil(total / limit) });
  } catch (error) {
    console.error('Admin users error:', error);
    res.status(500).json({ message: 'Error fetching users' });
  }
});

// ========================
// CREATE USER (with a one-time temporary password)
// ========================
router.post('/users', auth, authorize('admin'), async (req, res) => {
  try {
    const { name, email, role = 'student' } = req.body;

    if (!name || !email) {
      return res.status(400).json({ message: 'Name and email are required' });
    }

    if (!['student', 'teacher', 'admin'].includes(role)) {
      return res.status(400).json({ message: 'Invalid role' });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const existing = await User.findOne({ email: normalizedEmail });
    if (existing) {
      return res.status(400).json({ message: 'Email already exists' });
    }

    const temporaryPassword = generateTemporaryPassword();
    const user = new User({
      name: String(name).trim(),
      email: normalizedEmail,
      role,
      password: temporaryPassword,
      mustChangePassword: true,
    });
    await user.save();

    res.status(201).json({
      message: `Account created. Temporary password: ${temporaryPassword}`,
      temporaryPassword,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        mustChangePassword: true,
      },
    });
  } catch (error) {
    console.error('Admin create user error:', error);
    res.status(500).json({ message: 'Error creating user' });
  }
});

// ========================
// UPDATE USER ROLE
// ========================
router.patch('/users/:id/role', auth, authorize('admin'), async (req, res) => {
  try {
    const { role } = req.body;

    if (!['student', 'teacher', 'admin'].includes(role)) {
      return res.status(400).json({ message: 'Invalid role' });
    }

    if (req.params.id === req.user._id.toString()) {
      return res.status(400).json({ message: 'Cannot change your own role' });
    }

    const user = await User.findByIdAndUpdate(
      req.params.id,
      // An admin choosing the role is itself an approval.
      { role, teacherStatus: 'approved' },
      { new: true }
    ).select('-password');

    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    res.json({ message: `User role changed to ${role}`, user });
  } catch (error) {
    res.status(500).json({ message: 'Error updating user' });
  }
});

// ========================
// APPROVE A SELF-REGISTERED TEACHER
// ========================
router.patch('/users/:id/approve-teacher', auth, authorize('admin'), async (req, res) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user || user.role !== 'teacher') {
      return res.status(404).json({ message: 'Teacher not found' });
    }
    user.teacherStatus = 'approved';
    await user.save();
    res.json({ message: `${user.name} can now sign in as a teacher` });
  } catch (error) {
    console.error('Approve teacher error:', error);
    res.status(500).json({ message: 'Error approving teacher' });
  }
});

// ========================
// UPDATE USER ACCESS (free / paid)
// ========================
// Free access waives the one-time registration fee for that student only.
// It does NOT unlock paid past papers or answer reviews.
router.patch('/users/:id/access', auth, authorize('admin'), async (req, res) => {
  try {
    const { accessType } = req.body;

    if (!['paid', 'free'].includes(accessType)) {
      return res.status(400).json({ message: 'Invalid access type' });
    }

    const user = await User.findByIdAndUpdate(
      req.params.id,
      { accessType, isPaid: accessType === 'paid' },
      { new: true }
    ).select('-password');

    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    res.json({ message: `User access set to ${accessType}`, user });
  } catch (error) {
    res.status(500).json({ message: 'Error updating user' });
  }
});

// ========================
// UPDATE USER SUBSCRIPTION
// ========================
router.patch('/users/:id/subscription', auth, authorize('admin'), async (req, res) => {
  try {
    const { isPaid } = req.body;

    if (typeof isPaid !== 'boolean') {
      return res.status(400).json({ message: 'isPaid must be a boolean' });
    }

    if (req.params.id === req.user._id.toString()) {
      return res.status(400).json({ message: 'Cannot change your own subscription' });
    }

    const user = await User.findByIdAndUpdate(
      req.params.id,
      { isPaid, accessType: isPaid ? 'paid' : 'free' },
      { new: true, runValidators: true }
    ).select('-password');

    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    res.json({ message: `User marked as ${isPaid ? 'paid' : 'free'}`, user });
  } catch (error) {
    res.status(500).json({ message: 'Error updating user subscription' });
  }
});

// ========================
// RESET ONE USER PASSWORD
// ========================
router.post('/users/:id/reset-password', auth, authorize('admin'), async (req, res) => {
  try {
    const user = await User.findById(req.params.id);
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    const temporaryPassword = generateTemporaryPassword();
    await setUserPassword(user, temporaryPassword, { mustChangePassword: true });
    // The old answer may be forgotten or known to someone else.
    await SecurityQuestion.deleteMany({ user: user._id });

    res.json({
      message: `Temporary password for ${user.name}: ${temporaryPassword}`,
      temporaryPassword,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        mustChangePassword: true,
      },
    });
  } catch (error) {
    console.error('Admin reset password error:', error);
    res.status(500).json({ message: 'Error resetting password' });
  }
});

// ========================
// BULK RESET ALL STUDENT PASSWORDS
// ========================
router.post('/users/reset-passwords', auth, authorize('admin'), async (req, res) => {
  try {
    if (req.body?.confirm !== true) {
      return res.status(400).json({ message: 'Confirmation is required' });
    }

    // Done in small batches so each response (which carries the only copy of
    // the new passwords) arrives well before any timeout. An outdated app that
    // sends no batch size is refused rather than allowed to discard them.
    const limit = Number(req.body.limit);
    const offset = Number(req.body.offset) || 0;
    if (!Number.isInteger(limit) || limit < 1 || limit > 25 || !Number.isInteger(offset) || offset < 0) {
      return res.status(400).json({ message: 'Refresh the app to update it, then try the reset again' });
    }

    const total = await User.countDocuments({ role: 'student' });
    const students = await User.find({ role: 'student' }).sort({ _id: 1 }).skip(offset).limit(limit);
    const credentials = [];

    for (const user of students) {
      const temporaryPassword = generateTemporaryPassword();
      await setUserPassword(user, temporaryPassword, { mustChangePassword: true });
      // The old answer may be forgotten or known to someone else.
      await SecurityQuestion.deleteMany({ user: user._id });
      credentials.push({
        name: user.name,
        email: user.email,
        matricNumber: user.matricNumber || '',
        temporaryPassword,
      });
    }

    res.json({
      message: `Reset ${credentials.length} student password${credentials.length === 1 ? '' : 's'}`,
      resetCount: credentials.length,
      total,
      credentials,
    });
  } catch (error) {
    console.error('Admin bulk reset passwords error:', error);
    res.status(500).json({ message: 'Error resetting student passwords' });
  }
});

// ========================
// DELETE USER
// ========================
router.delete('/users/:id', auth, authorize('admin'), async (req, res) => {
  try {
    if (req.params.id === req.user._id.toString()) {
      return res.status(400).json({ message: 'Cannot delete yourself' });
    }

    const user = await User.findByIdAndDelete(req.params.id);
    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    await SecurityQuestion.deleteMany({ user: req.params.id });

    // Delete user's attempts
    await ExamAttempt.deleteMany({ student: req.params.id });

    // Delete user's questions and exams if teacher
    if (user.role === 'teacher') {
      await Question.deleteMany({ creator: req.params.id });
      const exams = await Exam.find({ creator: req.params.id });
      for (const exam of exams) {
        await ExamAttempt.deleteMany({ exam: exam._id });
      }
      await Exam.deleteMany({ creator: req.params.id });
    }

    res.json({ message: 'User deleted successfully' });
  } catch (error) {
    res.status(500).json({ message: 'Error deleting user' });
  }
});

// ========================
// GET ALL EXAMS (Admin view)
// ========================
router.get('/exams', auth, authorize('admin'), async (req, res) => {
  try {
    const filter = {};
    if (req.query.source && ['teacher', 'past'].includes(req.query.source)) {
      filter.source = req.query.source;
    }
    const exams = await Exam.find(filter)
      .populate('creator', 'name email')
      .sort({ createdAt: -1 });
    res.json(exams);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching exams' });
  }
});

// ========================
// GET ALL PAYMENTS (Admin view)
// ========================
router.get('/payments', auth, authorize('admin'), async (req, res) => {
  try {
    const filter = {};
    if (req.query.status && ['pending', 'paid', 'failed', 'expired'].includes(req.query.status)) {
      filter.status = req.query.status;
    }
    if (req.query.purpose && ['entry', 'review', 'registration'].includes(req.query.purpose)) {
      filter.purpose = req.query.purpose;
    }

    const payments = await Payment.find(filter)
      .populate('student', 'name email')
      .populate('exam', 'title subject year source')
      .sort({ createdAt: -1 })
      .limit(200);

    const totals = await Payment.aggregate([
      { $match: { status: 'paid' } },
      {
        $group: {
          _id: null,
          totalRevenue: { $sum: '$amount' },
          entryCount: { $sum: { $cond: [{ $eq: ['$purpose', 'entry'] }, 1, 0] } },
          reviewCount: { $sum: { $cond: [{ $eq: ['$purpose', 'review'] }, 1, 0] } },
          registrationCount: { $sum: { $cond: [{ $eq: ['$purpose', 'registration'] }, 1, 0] } }
        }
      }
    ]);

    res.json({
      payments,
      totals: totals[0] || { totalRevenue: 0, entryCount: 0, reviewCount: 0, registrationCount: 0 }
    });
  } catch (error) {
    res.status(500).json({ message: 'Error fetching payments' });
  }
});

// ========================
// DELETE ANY EXAM (Admin)
// ========================
router.delete('/exams/:id', auth, authorize('admin'), async (req, res) => {
  try {
    const exam = await Exam.findByIdAndDelete(req.params.id);
    if (!exam) {
      return res.status(404).json({ message: 'Exam not found' });
    }
    await ExamAttempt.deleteMany({ exam: req.params.id });
    res.json({ message: 'Exam deleted successfully' });
  } catch (error) {
    res.status(500).json({ message: 'Error deleting exam' });
  }
});

// ========================
// GET ALL ATTEMPTS (Admin view)
// ========================
router.get('/attempts', auth, authorize('admin'), async (req, res) => {
  try {
    const attempts = await ExamAttempt.find()
      .populate('student', 'name email')
      .populate('exam', 'title subject')
      .sort({ completedAt: -1 })
      .limit(100);
    res.json(attempts);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching attempts' });
  }
});

// ========================
// DELETE ATTEMPT
// ========================
router.delete('/attempts/:id', auth, authorize('admin'), async (req, res) => {
  try {
    const attempt = await ExamAttempt.findByIdAndDelete(req.params.id);
    if (!attempt) {
      return res.status(404).json({ message: 'Attempt not found' });
    }
    res.json({ message: 'Attempt deleted successfully' });
  } catch (error) {
    res.status(500).json({ message: 'Error deleting attempt' });
  }
});

// ========================
// PAST QUESTIONS ADMIN
// ========================

// LIST ALL PAST QUESTIONS (admin)
router.get('/past-questions', auth, authorize('admin'), async (req, res) => {
  try {
    const { subject, year, session, examType, teacher, search, page = 1, limit = 100 } = req.query;
    const filter = { isPastQuestion: true };

    if (subject) filter.subject = subject;
    if (year) filter.pastQuestionYear = parseInt(year);
    if (session) filter.pastQuestionSession = session;
    if (examType) filter.pastQuestionExamType = examType;
    if (teacher) filter.creator = teacher;

    if (search) {
      const regex = new RegExp(search.trim(), 'i');
      filter.$or = [
        { questionText: regex },
        { subject: regex },
        { category: regex },
        { tags: regex }
      ];
    }

    const total = await Question.countDocuments(filter);
    const questions = await Question.find(filter)
      .populate('creator', 'name email')
      .populate('originalCreator', 'name email')
      .sort({ movedToPastAt: -1, createdAt: -1 })
      .skip((page - 1) * parseInt(limit))
      .limit(parseInt(limit));

    res.json({ questions, total, pages: Math.ceil(total / parseInt(limit)) });
  } catch (error) {
    console.error('Admin past list error:', error);
    res.status(500).json({ message: 'Error fetching past questions' });
  }
});

// PAST QUESTIONS STATS (admin detailed)
router.get('/past-questions/stats', auth, authorize('admin'), async (req, res) => {
  try {
    const totalPast = await Question.countDocuments({ isPastQuestion: true });

    const byYear = await Question.aggregate([
      { $match: { isPastQuestion: true, pastQuestionYear: { $ne: null } } },
      { $group: { _id: '$pastQuestionYear', count: { $sum: 1 } } },
      { $sort: { _id: -1 } }
    ]);

    const bySubject = await Question.aggregate([
      { $match: { isPastQuestion: true } },
      { $group: { _id: '$subject', count: { $sum: 1 } } },
      { $sort: { count: -1 } }
    ]);

    const byTeacher = await Question.aggregate([
      { $match: { isPastQuestion: true } },
      { $group: { _id: '$creator', count: { $sum: 1 } } },
      { $lookup: { from: 'users', localField: '_id', foreignField: '_id', as: 'teacher' } },
      { $unwind: { path: '$teacher', preserveNullAndEmptyArrays: true } },
      { $project: { count: 1, name: '$teacher.name', email: '$teacher.email' } },
      { $sort: { count: -1 } },
      { $limit: 20 }
    ]);

    const bySession = await Question.aggregate([
      { $match: { isPastQuestion: true, pastQuestionSession: { $ne: null, $ne: '' } } },
      { $group: { _id: '$pastQuestionSession', count: { $sum: 1 } } },
      { $sort: { count: -1 } }
    ]);

    const byExamType = await Question.aggregate([
      { $match: { isPastQuestion: true, pastQuestionExamType: { $ne: null, $ne: '' } } },
      { $group: { _id: '$pastQuestionExamType', count: { $sum: 1 } } },
      { $sort: { count: -1 } }
    ]);

    const recent = await Question.find({ isPastQuestion: true })
      .populate('creator', 'name')
      .sort({ movedToPastAt: -1 })
      .limit(10)
      .select('questionText subject pastQuestionYear movedToPastAt creator');

    const byDifficulty = await Question.aggregate([
      { $match: { isPastQuestion: true } },
      { $group: { _id: '$difficulty', count: { $sum: 1 } } }
    ]);

    res.json({
      totalPast,
      byYear,
      bySubject,
      byTeacher,
      bySession,
      byExamType,
      byDifficulty,
      recent
    });
  } catch (error) {
    console.error('Admin past stats error:', error);
    res.status(500).json({ message: 'Error fetching past stats' });
  }
});

// UPDATE PAST QUESTION METADATA (admin)
router.patch('/past-questions/:id', auth, authorize('admin'), async (req, res) => {
  try {
    const { pastQuestionYear, pastQuestionSession, pastQuestionExamType, subject, category } = req.body;
    const update = {};

    if (pastQuestionYear !== undefined) update.pastQuestionYear = pastQuestionYear ? parseInt(pastQuestionYear) : null;
    if (pastQuestionSession !== undefined) update.pastQuestionSession = pastQuestionSession;
    if (pastQuestionExamType !== undefined) update.pastQuestionExamType = pastQuestionExamType;
    if (subject !== undefined) update.subject = subject;
    if (category !== undefined) update.category = category;

    const question = await Question.findOneAndUpdate(
      { _id: req.params.id, isPastQuestion: true },
      update,
      { new: true }
    ).populate('creator', 'name');

    if (!question) return res.status(404).json({ message: 'Past question not found' });

    res.json({ message: 'Past question updated', question });
  } catch (error) {
    res.status(500).json({ message: 'Error updating past question' });
  }
});

// RESTORE PAST QUESTION TO ACTIVE (admin)
router.patch('/past-questions/:id/restore', auth, authorize('admin'), async (req, res) => {
  try {
    const question = await Question.findOneAndUpdate(
      { _id: req.params.id, isPastQuestion: true },
      {
        $set: { isPastQuestion: false, movedToPastAt: null },
        $unset: { pastQuestionYear: '', pastQuestionSession: '', pastQuestionExamType: '' }
      },
      { new: true }
    );
    if (!question) return res.status(404).json({ message: 'Past question not found' });
    res.json({ message: 'Restored to active bank', question });
  } catch (error) {
    res.status(500).json({ message: 'Error restoring' });
  }
});

// BULK RESTORE (admin)
router.post('/past-questions/bulk-restore', auth, authorize('admin'), async (req, res) => {
  try {
    const { questionIds } = req.body;
    if (!questionIds || questionIds.length === 0) return res.status(400).json({ message: 'No IDs' });

    const result = await Question.updateMany(
      { _id: { $in: questionIds }, isPastQuestion: true },
      {
        $set: { isPastQuestion: false, movedToPastAt: null },
        $unset: { pastQuestionYear: '', pastQuestionSession: '', pastQuestionExamType: '' }
      }
    );
    res.json({ message: `Restored ${result.modifiedCount}`, modifiedCount: result.modifiedCount });
  } catch (error) {
    res.status(500).json({ message: 'Error bulk restoring' });
  }
});

// DELETE PAST QUESTION (admin)
router.delete('/past-questions/:id', auth, authorize('admin'), async (req, res) => {
  try {
    const q = await Question.findOneAndDelete({ _id: req.params.id, isPastQuestion: true });
    if (!q) return res.status(404).json({ message: 'Past question not found' });
    res.json({ message: 'Past question deleted' });
  } catch (error) {
    res.status(500).json({ message: 'Error deleting' });
  }
});

// BULK DELETE PAST QUESTIONS (admin)
router.post('/past-questions/bulk-delete', auth, authorize('admin'), async (req, res) => {
  try {
    const { questionIds } = req.body;
    if (!questionIds || questionIds.length === 0) return res.status(400).json({ message: 'No IDs' });

    const result = await Question.deleteMany({ _id: { $in: questionIds }, isPastQuestion: true });
    res.json({ message: `Deleted ${result.deletedCount}`, deletedCount: result.deletedCount });
  } catch (error) {
    res.status(500).json({ message: 'Error bulk deleting' });
  }
});

// ========================
// CREATE ADMIN ACCOUNT
// ========================
router.post('/create-admin', auth, authorize('admin'), async (req, res) => {
  try {
    const { name, email, password } = req.body;

    const existing = await User.findOne({ email });
    if (existing) {
      return res.status(400).json({ message: 'Email already exists' });
    }

    const user = new User({ name, email, password, role: 'admin' });
    await user.save();

    res.status(201).json({
      message: 'Admin account created',
      user: { id: user._id, name: user.name, email: user.email, role: user.role }
    });
  } catch (error) {
    res.status(500).json({ message: 'Error creating admin' });
  }
});

module.exports = router;
