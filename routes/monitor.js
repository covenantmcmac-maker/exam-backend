const router = require('express').Router();
const User = require('../models/User');
const Exam = require('../models/Exam');
const ExamAttempt = require('../models/ExamAttempt');
const Question = require('../models/Question');
const { auth, authorize } = require('../middleware/auth');
const { idOf } = require('../services/marking');
const { finalizeAttempt } = require('./attempts');

// The app pings every minute, so three missed pings means gone.
const ONLINE_MS = 3 * 60 * 1000;
// Unsubmitted attempts whose time ran out are listed for a day, not forever.
const OVERDUE_MS = 24 * 60 * 60 * 1000;

const isOnline = (user) =>
  Boolean(user?.lastSeenAt) && Date.now() - new Date(user.lastSeenAt).getTime() < ONLINE_MS;

// ONLINE USERS (admin)
router.get('/online', auth, authorize('admin'), async (req, res) => {
  try {
    const filter = { lastSeenAt: { $gt: new Date(Date.now() - ONLINE_MS) } };
    const [count, users] = await Promise.all([
      User.countDocuments(filter),
      User.find(filter)
        .select('name role matricNumber school lastSeenAt')
        .populate('school', 'name')
        .sort({ name: 1 })
        .limit(500)
        .lean()
    ]);
    res.json({
      count,
      users: users.map(u => ({
        _id: u._id,
        name: u.name,
        role: u.role,
        matricNumber: u.matricNumber || '',
        school: u.school?.name || ''
      }))
    });
  } catch (error) {
    console.error('Online users error:', error);
    res.status(500).json({ message: 'Error loading online users' });
  }
});

// EXAMS BEING WRITTEN — admins see all, teachers only their own.
router.get('/exams', auth, authorize('teacher', 'admin'), async (req, res) => {
  try {
    const filter = { status: 'in-progress' };
    if (req.user.role !== 'admin') {
      const own = await Exam.find({ creator: req.user._id }).select('_id').lean();
      filter.exam = { $in: own.map(e => e._id) };
    }
    const attempts = await ExamAttempt.find(filter)
      .populate('student', 'name matricNumber lastSeenAt')
      .populate('exam', 'title duration settings')
      .sort({ startedAt: -1 })
      .limit(1000)
      .lean();

    const now = Date.now();
    const rows = attempts
      .filter(a => a.exam && a.student)
      .map(a => {
        const minutes = a.exam.settings?.duration || a.exam.duration || 60;
        const endsAt = new Date(a.startedAt).getTime() + minutes * 60 * 1000;
        return {
          attemptId: a._id,
          examTitle: a.exam.title,
          studentName: a.student.name,
          matricNumber: a.student.matricNumber || '',
          startedAt: a.startedAt,
          endsAt: new Date(endsAt),
          overdue: endsAt <= now,
          online: isOnline(a.student),
          total: (a.answers || []).length,
          answered: (a.answers || []).filter(
            x => Number.isInteger(x.selectedOption) || x.textAnswer?.trim()
          ).length,
          warnings: (a.securityViolations?.count || 0) + (a.violations?.length || 0)
        };
      })
      .filter(r => now - r.endsAt.getTime() < OVERDUE_MS);

    res.json({ attempts: rows });
  } catch (error) {
    console.error('Live exams error:', error);
    res.status(500).json({ message: 'Error loading live exams' });
  }
});

// STOP ONE STUDENT — submits and marks whatever has been saved.
router.post('/attempts/:id/stop', auth, authorize('teacher', 'admin'), async (req, res) => {
  try {
    const attempt = await ExamAttempt.findById(req.params.id);
    if (!attempt) return res.status(404).json({ message: 'Attempt not found' });
    const exam = await Exam.findById(attempt.exam).populate('questions.question');
    if (!exam) return res.status(404).json({ message: 'Exam not found' });
    if (req.user.role !== 'admin' && idOf(exam.creator) !== idOf(req.user)) {
      return res.status(403).json({ message: 'You can only stop students in your own exams' });
    }
    if (attempt.status !== 'in-progress') {
      return res.status(409).json({ message: 'This student has already submitted' });
    }

    attempt.stoppedAt = new Date();
    attempt.stoppedByName = req.user.name;
    attempt.stopReason = String(req.body.reason || '').trim().slice(0, 200);
    await finalizeAttempt(attempt, exam, { forced: true });
    res.json({ message: 'Exam stopped. Saved answers were submitted.' });
  } catch (error) {
    console.error('Stop exam error:', error);
    res.status(500).json({ message: 'Could not stop the exam' });
  }
});

module.exports = router;
