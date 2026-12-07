const router = require('express').Router();
const ExamAttempt = require('../models/ExamAttempt');
const Exam = require('../models/Exam');
const Question = require('../models/Question');
const { auth, authorize } = require('../middleware/auth');

// START ATTEMPT
router.post('/start', auth, async (req, res) => {
  try {
    const { examId } = req.body;

    if (!examId) {
      return res.status(400).json({ message: 'Exam ID is required' });
    }

    const exam = await Exam.findById(examId);
    if (!exam) {
      return res.status(404).json({ message: 'Exam not found' });
    }

    // Enforce the same rules as /join — previously anyone with the exam ID
    // could start an unpublished, out-of-window, or over-limit attempt.
    const isOwner = exam.creator.toString() === req.user._id.toString();
    if (!exam.settings.isPublished && !isOwner && req.user.role !== 'admin') {
      return res.status(404).json({ message: 'Exam not found' });
    }

    const now = new Date();
    if (exam.settings.startDate && now < new Date(exam.settings.startDate)) {
      return res.status(400).json({ message: 'Exam has not started yet' });
    }
    if (exam.settings.endDate && now > new Date(exam.settings.endDate)) {
      return res.status(400).json({ message: 'Exam has ended' });
    }

    const existingAttempt = await ExamAttempt.findOne({
      exam: examId,
      student: req.user._id,
      status: 'in-progress'
    });

    if (existingAttempt) {
      return res.json({ message: 'Resuming attempt', attempt: existingAttempt });
    }

    const attemptCount = await ExamAttempt.countDocuments({
      exam: examId,
      student: req.user._id,
      status: { $ne: 'in-progress' }
    });
    if (attemptCount >= (exam.settings.maxAttempts || 1)) {
      return res.status(400).json({ message: 'Maximum attempts reached' });
    }

    const attempt = new ExamAttempt({
      exam: examId,
      student: req.user._id,
      totalPoints: exam.settings.totalMarks,
      answers: exam.questions.map(q => ({
        question: q.question,
        pointsEarned: 0
      }))
    });

    await attempt.save();
    res.status(201).json({ message: 'Exam started', attempt });
  } catch (error) {
    console.error('Start attempt error:', error);
    res.status(500).json({ message: 'Error starting exam' });
  }
});

// SAVE ANSWER
router.patch('/:attemptId/answer', auth, async (req, res) => {
  try {
    const { questionId, selectedOption, textAnswer } = req.body;

    const attempt = await ExamAttempt.findOne({
      _id: req.params.attemptId,
      student: req.user._id,
      status: 'in-progress'
    });

    if (!attempt) {
      return res.status(404).json({ message: 'Active attempt not found' });
    }

    const answerIndex = attempt.answers.findIndex(
      a => a.question && a.question.toString() === questionId
    );

    if (answerIndex !== -1) {
      attempt.answers[answerIndex].selectedOption = selectedOption;
      attempt.answers[answerIndex].textAnswer = textAnswer;
    } else {
      attempt.answers.push({ question: questionId, selectedOption, textAnswer });
    }

    await attempt.save();
    res.json({ message: 'Answer saved' });
  } catch (error) {
    res.status(500).json({ message: 'Error saving answer' });
  }
});

// SUBMIT EXAM
router.post('/:attemptId/submit', auth, async (req, res) => {
  try {
    const attempt = await ExamAttempt.findOne({
      _id: req.params.attemptId,
      student: req.user._id,
      status: 'in-progress'
    });

    if (!attempt) {
      return res.status(404).json({ message: 'Active attempt not found' });
    }

    const exam = await Exam.findById(attempt.exam)
      .populate('questions.question');

    let totalScore = 0;

    for (let i = 0; i < attempt.answers.length; i++) {
      const answer = attempt.answers[i];
      const question = await Question.findById(answer.question);
      if (!question) continue;

      const examQ = exam.questions.find(
        q => q.question._id.toString() === answer.question.toString()
      );
      const maxPoints = examQ?.points || question.points || 1;

      if (question.questionType === 'multiple-choice' ||
          question.questionType === 'true-false') {
        const correctIndex = question.options.findIndex(o => o.isCorrect);
        const isCorrect = answer.selectedOption === correctIndex;
        attempt.answers[i].isCorrect = isCorrect;
        attempt.answers[i].pointsEarned = isCorrect ? maxPoints : 0;
        if (isCorrect) totalScore += maxPoints;
      } else if (question.questionType === 'short-answer' ||
                 question.questionType === 'fill-blank') {
        const isCorrect = answer.textAnswer?.toLowerCase().trim() ===
                         question.correctAnswer?.toLowerCase().trim();
        attempt.answers[i].isCorrect = isCorrect;
        attempt.answers[i].pointsEarned = isCorrect ? maxPoints : 0;
        if (isCorrect) totalScore += maxPoints;
      }
    }

    attempt.score = totalScore;
    attempt.percentage = attempt.totalPoints > 0
      ? (totalScore / attempt.totalPoints) * 100
      : 0;
    attempt.completedAt = new Date();
    attempt.timeSpent = Math.floor(
      (attempt.completedAt - attempt.startedAt) / 1000
    );

    // Server-side timer enforcement: submissions arriving well past the
    // duration are marked timed-out (60s grace for network/client lag).
    const durationSec = (exam.settings.duration || 60) * 60;
    attempt.status = attempt.timeSpent > durationSec + 60 ? 'timed-out' : 'completed';

    await attempt.save();

    // Check if teacher wants to show results
    if (exam.settings.showResults) {
      res.json({
        message: 'Exam submitted successfully',
        showResults: true,
        score: attempt.score,
        totalPoints: attempt.totalPoints,
        percentage: attempt.percentage.toFixed(2),
        timeSpent: attempt.timeSpent,
        // passingMarks is a percentage (matches stats + app UI), not raw points.
        passed: attempt.percentage >= (exam.settings.passingMarks || 0)
      });
    } else {
      res.json({
        message: 'Exam submitted successfully',
        showResults: false,
        timeSpent: attempt.timeSpent
      });
    }
  } catch (error) {
    console.error('Submit error:', error);
    res.status(500).json({ message: 'Error submitting exam' });
  }
});

// GET MY ATTEMPTS
router.get('/my-attempts', auth, async (req, res) => {
  try {
    const attempts = await ExamAttempt.find({
      student: req.user._id,
      status: { $ne: 'in-progress' }
    })
    .populate('exam', 'title subject settings')
    .sort({ completedAt: -1 });

    res.json(attempts);
  } catch (error) {
    res.status(500).json({ message: 'Error fetching attempts' });
  }
});

// MANUAL GRADE
router.patch('/:attemptId/grade', auth, authorize('teacher', 'admin'), async (req, res) => {
  try {
    const { grades } = req.body;

    if (!Array.isArray(grades)) {
      return res.status(400).json({ message: 'Grades array is required' });
    }

    const attempt = await ExamAttempt.findById(req.params.attemptId);
    if (!attempt) {
      return res.status(404).json({ message: 'Attempt not found' });
    }

    // Teachers may only grade attempts on their own exams.
    if (req.user.role === 'teacher') {
      const exam = await Exam.findOne({
        _id: attempt.exam,
        creator: req.user._id
      });
      if (!exam) {
        return res.status(403).json({ message: 'Not authorized to grade this attempt' });
      }
    }

    for (const grade of grades) {
      const points = Number(grade.pointsEarned);
      if (Number.isNaN(points) || points < 0) continue;
      const answerIndex = attempt.answers.findIndex(
        a => a.question.toString() === grade.questionId
      );
      if (answerIndex !== -1) {
        attempt.answers[answerIndex].pointsEarned = points;
        attempt.answers[answerIndex].isCorrect = points > 0;
      }
    }

    // Recompute from the answers instead of adding on top — re-grading an
    // attempt previously inflated the score on every save.
    attempt.score = attempt.answers.reduce(
      (sum, a) => sum + (a.pointsEarned || 0), 0
    );
    attempt.percentage = attempt.totalPoints > 0
      ? (attempt.score / attempt.totalPoints) * 100
      : 0;
    attempt.status = 'graded';

    await attempt.save();
    res.json({ message: 'Graded successfully', attempt });
  } catch (error) {
    res.status(500).json({ message: 'Error grading attempt' });
  }
});
// DELETE ATTEMPT (Teacher)
router.delete('/:attemptId', auth, authorize('teacher', 'admin'), async (req, res) => {
  try {
    const attempt = await ExamAttempt.findById(req.params.attemptId)
      .populate('exam');

    if (!attempt) {
      return res.status(404).json({ message: 'Attempt not found' });
    }

    // Check if teacher owns the exam
    if (req.user.role === 'teacher') {
      const exam = await Exam.findOne({
        _id: attempt.exam._id || attempt.exam,
        creator: req.user._id
      });
      if (!exam) {
        return res.status(403).json({ message: 'Not authorized to delete this attempt' });
      }
    }

    await ExamAttempt.findByIdAndDelete(req.params.attemptId);
    res.json({ message: 'Attempt deleted. Student can retake the exam.' });
  } catch (error) {
    res.status(500).json({ message: 'Error deleting attempt' });
  }
});

module.exports = router;