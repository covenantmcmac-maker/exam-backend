const router = require('express').Router();
const ExamAttempt = require('../models/ExamAttempt');
const Exam = require('../models/Exam');
const Question = require('../models/Question');
const { auth, authorize } = require('../middleware/auth');
const { requireEntryPayment, requireReviewAccess } = require('../services/payment-access');
const { requireExamAvailability, requireTeacherExamAccess } = require('../services/exam-access');
const { hasPassed } = require('../services/pass-mark');
const { TEXT_TYPES, idOf, awaitsMarking } = require('../services/marking');

const MAX_SECURITY_WARNINGS = 3;
const MAX_SAFE_MODE_VIOLATIONS = 3;
const SAFE_MODE_VIOLATION_TYPES = ['copy', 'paste', 'screenshot', 'app-background', 'print-screen'];

function getQuestionId(value) {
  if (!value) return '';
  if (value._id) return value._id.toString();
  return value.toString();
}

function buildSubmitResult(exam, attempt, message = 'Exam submitted successfully') {
  const base = {
    message,
    showResults: exam.settings.showResults !== false,
    allowReview: !!exam.settings.allowReview,
    attemptId: attempt._id,
    timeSpent: attempt.timeSpent
  };

  if (exam.settings.showResults === false) {
    return base;
  }

  return {
    ...base,
    score: attempt.score,
    totalPoints: attempt.totalPoints,
    percentage: (attempt.percentage || 0).toFixed(2),
    pendingReview: !!attempt.pendingReview,
    // No pass/fail verdict until the essays are marked.
    passed: attempt.pendingReview ? undefined : hasPassed(exam, attempt.percentage)
  };
}

/**
 * Copy the client's latest answers onto the attempt before it is graded, so an
 * answer whose autosave failed on a bad network still counts. Only questions
 * already on the attempt are touched.
 */
function applyAnswers(attempt, answers) {
  if (!Array.isArray(answers)) return;
  const latest = new Map(
    answers.filter(a => a && a.questionId).map(a => [String(a.questionId), a])
  );
  attempt.answers.forEach((answer) => {
    const update = latest.get(getQuestionId(answer.question));
    if (!update) return;
    if (Number.isInteger(update.selectedOption)) answer.selectedOption = update.selectedOption;
    if (typeof update.textAnswer === 'string') answer.textAnswer = update.textAnswer;
  });
}

/** Grade and close an active attempt. Used for manual and policy submissions. */
async function finalizeAttempt(attempt, exam, { message, forced = false, securityAutoSubmit = false } = {}) {
  let totalScore = 0;
  let pendingReview = false;
  const examQuestions = exam.questions || [];

  for (let i = 0; i < attempt.answers.length; i++) {
    const answer = attempt.answers[i];
    const questionId = getQuestionId(answer.question);
    const examQ = examQuestions.find(
      q => q.question && getQuestionId(q.question) === questionId
    );
    const question = examQ?.question || await Question.findById(answer.question);
    if (!question) continue;

    const maxPoints = examQ?.points || question.points || 1;
    if (awaitsMarking(question, answer)) pendingReview = true;

    if (question.questionType === 'multiple-choice' ||
        question.questionType === 'true-false') {
      const correctIndex = (question.options || []).findIndex(o => o.isCorrect);
      const isCorrect = answer.selectedOption === correctIndex;
      attempt.answers[i].isCorrect = isCorrect;
      attempt.answers[i].pointsEarned = isCorrect ? maxPoints : 0;
      if (isCorrect) totalScore += maxPoints;
    } else if (question.questionType === 'short-answer' ||
               question.questionType === 'fill-blank') {
      const expected = (question.correctAnswer || '').toLowerCase().trim();
      const given = (answer.textAnswer || '').toLowerCase().trim();
      const isCorrect = expected !== '' && given === expected;
      attempt.answers[i].isCorrect = isCorrect;
      attempt.answers[i].pointsEarned = isCorrect ? maxPoints : 0;
      if (isCorrect) totalScore += maxPoints;
    }
  }

  attempt.totalPoints = attempt.totalPoints || exam.settings.totalMarks || 0;
  attempt.score = totalScore;
  attempt.percentage = attempt.totalPoints > 0
    ? (totalScore / attempt.totalPoints) * 100
    : 0;
  attempt.status = 'completed';
  attempt.pendingReview = pendingReview;
  attempt.forcedSubmission = forced;
  attempt.completedAt = new Date();
  attempt.timeSpent = Math.floor(
    (attempt.completedAt - attempt.startedAt) / 1000
  );

  if (securityAutoSubmit) {
    attempt.securityViolations = attempt.securityViolations || {};
    attempt.securityViolations.autoSubmitted = true;
  }

  await attempt.save();
  return { exam, result: buildSubmitResult(exam, attempt, message) };
}

function sanitizeStudentAttempt(attempt) {
  const obj = attempt.toObject ? attempt.toObject() : attempt;
  const exam = obj.exam && typeof obj.exam === 'object' ? obj.exam : null;
  const showResults = exam?.settings?.showResults !== false;
  const allowReview = !!exam?.settings?.allowReview;

  obj.canReview = allowReview;
  delete obj.answers;

  if (!showResults) {
    obj.resultsHidden = true;
    delete obj.score;
    delete obj.percentage;
  }

  return obj;
}

function buildCorrectAnswer(question) {
  if (question.questionType === 'multiple-choice' || question.questionType === 'true-false') {
    const correctIndex = (question.options || []).findIndex(o => o.isCorrect);
    return {
      correctOptionIndex: correctIndex >= 0 ? correctIndex : undefined,
      correctAnswer: correctIndex >= 0 ? question.options[correctIndex]?.text : question.correctAnswer
    };
  }

  return {
    correctOptionIndex: undefined,
    correctAnswer: question.correctAnswer || ''
  };
}

// START ATTEMPT
router.post('/start', auth, async (req, res) => {
  try {
    const { examId } = req.body;

    const exam = await Exam.findById(examId);
    if (!exam) {
      return res.status(404).json({ message: 'Exam not found' });
    }

    if (!(await requireTeacherExamAccess(req, res, exam))) return;

    // Paid past-question papers: no payment → no start.
    if (!(await requireEntryPayment(req, res, exam))) return;

    const existingAttempt = await ExamAttempt.findOne({
      exam: examId,
      student: req.user._id,
      status: 'in-progress'
    });

    if (existingAttempt) {
      return res.json({ message: 'Resuming attempt', attempt: existingAttempt });
    }

    const stopped = await ExamAttempt.findOne({
      exam: examId,
      student: req.user._id,
      stoppedAt: { $exists: true }
    });
    if (stopped) {
      return res.status(403).json({
        message: 'Your exam was stopped. Ask your teacher or the admin if you need to retake it.'
      });
    }

    if (!(await requireExamAvailability(req, res, exam))) return;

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

// Lets the exam screen notice that it has been stopped.
router.get('/:attemptId/status', auth, async (req, res) => {
  try {
    const attempt = await ExamAttempt.findOne({
      _id: req.params.attemptId,
      student: req.user._id
    });
    if (!attempt) return res.status(404).json({ message: 'Attempt not found' });
    res.json({
      status: attempt.status,
      stopped: !!attempt.stoppedAt,
      reason: attempt.stopReason || ''
    });
  } catch (error) {
    res.status(500).json({ message: 'Error checking exam' });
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

// RECORD SAFE EXAM MODE VIOLATION
router.post('/:attemptId/security-flag', auth, async (req, res) => {
  try {
    const reason = (req.body.reason || 'Student left the exam page').toString().slice(0, 200);

    const attempt = await ExamAttempt.findOne({
      _id: req.params.attemptId,
      student: req.user._id
    });

    if (!attempt) {
      return res.status(404).json({ message: 'Attempt not found' });
    }

    if (attempt.status !== 'in-progress') {
      const exam = await Exam.findById(attempt.exam);
      return res.json({
        message: 'Attempt has already been submitted',
        warningCount: attempt.securityViolations?.count || 0,
        warningsRemaining: 0,
        autoSubmitted: !!attempt.securityViolations?.autoSubmitted,
        result: exam ? buildSubmitResult(exam, attempt) : undefined
      });
    }

    // Exams without safe mode never collect strikes, including from older
    // copies of the app that are still cached on a student's device.
    const settingsExam = await Exam.findById(attempt.exam);
    if (!settingsExam?.settings?.safeMode) {
      return res.json({
        message: 'Safe exam mode is not enabled for this exam',
        warningCount: 0,
        warningsRemaining: MAX_SECURITY_WARNINGS,
        autoSubmitted: false
      });
    }

    attempt.securityViolations = attempt.securityViolations || { count: 0, events: [] };
    attempt.securityViolations.count = (attempt.securityViolations.count || 0) + 1;
    attempt.securityViolations.events = attempt.securityViolations.events || [];
    attempt.securityViolations.events.push({ reason, occurredAt: new Date() });

    const warningCount = attempt.securityViolations.count;

    if (warningCount >= MAX_SECURITY_WARNINGS) {
      const exam = await Exam.findById(attempt.exam).populate('questions.question');
      if (!exam) {
        return res.status(404).json({ message: 'Exam not found' });
      }
      applyAnswers(attempt, req.body.answers);
      const { result } = await finalizeAttempt(attempt, exam, {
        message: 'Exam auto-submitted after repeated safe exam mode warnings',
        securityAutoSubmit: true
      });
      return res.json({
        message: 'Exam auto-submitted after repeated safe exam mode warnings',
        warningCount,
        warningsRemaining: 0,
        autoSubmitted: true,
        result
      });
    }

    await attempt.save();
    res.json({
      message: 'Safe exam mode warning recorded',
      warningCount,
      warningsRemaining: MAX_SECURITY_WARNINGS - warningCount,
      autoSubmitted: false
    });
  } catch (error) {
    console.error('Security flag error:', error);
    res.status(500).json({ message: 'Error recording safe exam mode warning' });
  }
});

// REPORT SAFE-MODE VIOLATION
// The server owns the three-strike decision, so reloading the client cannot reset it.
router.post('/:attemptId/violation', auth, async (req, res) => {
  try {
    const type = req.body.type;
    if (!SAFE_MODE_VIOLATION_TYPES.includes(type)) {
      return res.status(400).json({ message: 'Invalid violation type' });
    }

    const attempt = await ExamAttempt.findOne({
      _id: req.params.attemptId,
      student: req.user._id,
      status: 'in-progress'
    });
    if (!attempt) return res.status(404).json({ message: 'Active attempt not found' });

    const exam = await Exam.findById(attempt.exam).populate('questions.question');
    if (!exam || !exam.settings.safeMode) {
      return res.status(403).json({ message: 'Safe mode is not enabled for this exam' });
    }

    attempt.violations.push({ type, occurredAt: new Date() });
    const violationCount = attempt.violations.length;
    if (violationCount >= MAX_SAFE_MODE_VIOLATIONS) {
      applyAnswers(attempt, req.body.answers);
      const { result } = await finalizeAttempt(attempt, exam, {
        message: 'Three safe-mode violations recorded. Exam submitted automatically.',
        forced: true
      });
      return res.json({
        message: 'Three safe-mode violations recorded. Exam submitted automatically.',
        violationCount,
        submitted: true,
        result
      });
    }

    await attempt.save();
    res.json({
      message: `Safe-mode violation ${violationCount} of ${MAX_SAFE_MODE_VIOLATIONS} recorded.`,
      violationCount,
      submitted: false
    });
  } catch (error) {
    console.error('Safe-mode violation error:', error);
    res.status(500).json({ message: 'Could not record safe-mode violation' });
  }
});

// SUBMIT EXAM
router.post('/:attemptId/submit', auth, async (req, res) => {
  try {
    const attempt = await ExamAttempt.findOne({
      _id: req.params.attemptId,
      student: req.user._id
    });

    if (!attempt) {
      return res.status(404).json({ message: 'Attempt not found' });
    }

    if (attempt.status !== 'in-progress') {
      const exam = await Exam.findById(attempt.exam);
      if (!exam) return res.status(404).json({ message: 'Exam not found' });
      return res.json(buildSubmitResult(exam, attempt, 'Exam already submitted'));
    }

    const exam = await Exam.findById(attempt.exam).populate('questions.question');
    if (!exam) return res.status(404).json({ message: 'Exam not found' });

    applyAnswers(attempt, req.body?.answers);
    const { result } = await finalizeAttempt(attempt, exam);
    res.json(result);
  } catch (error) {
    console.error('Submit error:', error);
    res.status(error.status || 500).json({ message: error.status ? error.message : 'Error submitting exam' });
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

    res.json(attempts.map(sanitizeStudentAttempt));
  } catch (error) {
    res.status(500).json({ message: 'Error fetching attempts' });
  }
});

// REVIEW A COMPLETED ATTEMPT
// Students see their script plus the correct answers and explanations.
// Locked behind the exam's review fee (teacher exams: teacher-set fee;
// past papers: platform fee). Exam owners (teacher/admin) get in for free.
router.get('/:attemptId/review', auth, async (req, res) => {
  try {
    const attempt = await ExamAttempt.findById(req.params.attemptId).populate({
      path: 'exam',
      populate: { path: 'questions.question' }
    });

    if (!attempt || attempt.status === 'in-progress') {
      return res.status(404).json({ message: 'Completed attempt not found' });
    }

    const exam = attempt.exam;

    const isOwner =
      req.user.role === 'admin' ||
      (req.user.role === 'teacher' && getQuestionId(exam.creator) === getQuestionId(req.user));
    const isStudent = attempt.student.toString() === req.user._id.toString();

    if (!isOwner && !isStudent) {
      return res.status(403).json({ message: 'Not allowed to view this attempt' });
    }

    // Exam owners may always review; students need the teacher's permission.
    if (isStudent && !isOwner && !exam?.settings?.allowReview) {
      return res.status(403).json({ message: 'Review is not enabled for this exam' });
    }

    // Students pay the review fee; owners don't.
    if (isStudent && !(await requireReviewAccess(req, res, exam, attempt))) return;

    const answersByQuestion = new Map(
      (attempt.answers || []).map(answer => [getQuestionId(answer.question), answer])
    );

    const questions = (exam.questions || [])
      .filter(ref => ref.question)
      .map((ref, order) => {
        const question = ref.question;
        const questionId = getQuestionId(question);
        const answer = answersByQuestion.get(questionId);
        const { correctOptionIndex, correctAnswer } = buildCorrectAnswer(question);

        return {
          order,
          questionId,
          questionText: question.questionText,
          questionType: question.questionType,
          points: ref.points || question.points || 1,
          options: (question.options || []).map(option => ({
            _id: option._id,
            text: option.text
          })),
          selectedOption: answer?.selectedOption,
          textAnswer: answer?.textAnswer,
          isCorrect: answer?.isCorrect,
          pointsEarned: answer?.pointsEarned || 0,
          correctOptionIndex,
          correctAnswer,
          explanation: question.explanation || ''
        };
      });

    const payload = {
      attemptId: attempt._id,
      exam: {
        _id: exam._id,
        title: exam.title,
        subject: exam.subject,
        settings: {
          showResults: exam.settings.showResults !== false,
          allowReview: !!exam.settings.allowReview,
          passingMarks: exam.settings.passingMarks,
          totalMarks: exam.settings.totalMarks
        }
      },
      timeSpent: attempt.timeSpent,
      completedAt: attempt.completedAt,
      pendingReview: !!attempt.pendingReview,
      questions
    };

    if (exam.settings.showResults !== false) {
      payload.score = attempt.score;
      payload.totalPoints = attempt.totalPoints;
      payload.percentage = attempt.percentage;
      payload.passed = attempt.pendingReview ? undefined : hasPassed(exam, attempt.percentage);
    }

    res.json(payload);
  } catch (error) {
    console.error('Review error:', error);
    res.status(500).json({ message: 'Error loading review' });
  }
});

/**
 * Load a submitted attempt for marking. Only the exam's creator or an admin
 * may see or change marks. Sends the error response itself and returns null.
 */
async function loadForMarking(req, res) {
  const attempt = await ExamAttempt.findById(req.params.attemptId);
  if (!attempt || attempt.status === 'in-progress') {
    res.status(404).json({ message: 'Submitted attempt not found' });
    return null;
  }
  const exam = await Exam.findById(attempt.exam).populate('questions.question');
  if (!exam) {
    res.status(404).json({ message: 'Exam not found' });
    return null;
  }
  if (req.user.role !== 'admin' && idOf(exam.creator) !== idOf(req.user)) {
    res.status(403).json({ message: 'You can only mark your own exams' });
    return null;
  }

  // The written-answer questions on this attempt, keyed by question id.
  const written = new Map();
  for (const ref of exam.questions || []) {
    const question = ref.question;
    if (question && TEXT_TYPES.includes(question.questionType)) {
      written.set(idOf(question), {
        question,
        maxPoints: ref.points || question.points || 1
      });
    }
  }
  return { attempt, exam, written };
}

// WRITTEN ANSWERS TO MARK
router.get('/:attemptId/marking', auth, authorize('teacher', 'admin'), async (req, res) => {
  try {
    const loaded = await loadForMarking(req, res);
    if (!loaded) return;
    const { attempt, exam, written } = loaded;
    await attempt.populate('student', 'name email');

    const questions = attempt.answers
      .filter(answer => written.has(idOf(answer.question)))
      .map(answer => {
        const { question, maxPoints } = written.get(idOf(answer.question));
        const marked = question.questionType === 'essay'
          ? !awaitsMarking(question, answer)
          : true;
        return {
          questionId: idOf(question),
          questionText: question.questionText,
          questionType: question.questionType,
          modelAnswer: question.correctAnswer || question.explanation || '',
          textAnswer: answer.textAnswer || '',
          maxPoints,
          pointsEarned: answer.pointsEarned || 0,
          marked
        };
      });

    res.json({
      attemptId: attempt._id,
      examTitle: exam.title,
      studentName: attempt.student?.name || 'Student',
      score: attempt.score,
      totalPoints: attempt.totalPoints,
      questions
    });
  } catch (error) {
    console.error('Marking load error:', error);
    res.status(500).json({ message: 'Error loading answers' });
  }
});

// MANUAL GRADE
router.patch('/:attemptId/grade', auth, authorize('teacher', 'admin'), async (req, res) => {
  try {
    const { grades } = req.body;
    if (!Array.isArray(grades) || grades.length === 0) {
      return res.status(400).json({ message: 'Enter at least one mark' });
    }

    const loaded = await loadForMarking(req, res);
    if (!loaded) return;
    const { attempt, exam, written } = loaded;

    // Validate everything before changing anything.
    const changes = [];
    for (const grade of grades) {
      const answer = attempt.answers.find(a => idOf(a.question) === String(grade?.questionId));
      const info = written.get(String(grade?.questionId));
      const points = grade?.pointsEarned;
      if (!answer || !info) {
        return res.status(400).json({ message: 'Only written answers on this attempt can be marked' });
      }
      if (typeof points !== 'number' || !Number.isFinite(points) || points < 0 || points > info.maxPoints) {
        return res.status(400).json({ message: `Marks must be between 0 and ${info.maxPoints}` });
      }
      changes.push({ answer, points });
    }

    for (const { answer, points } of changes) {
      answer.pointsEarned = points;
      answer.isCorrect = points > 0;
      answer.graded = true;
    }

    // Recalculate from the answers, so marking twice never adds marks twice.
    attempt.score = attempt.answers.reduce((sum, a) => sum + (a.pointsEarned || 0), 0);
    attempt.percentage = attempt.totalPoints > 0
      ? (attempt.score / attempt.totalPoints) * 100
      : 0;
    attempt.pendingReview = attempt.answers.some(
      a => awaitsMarking(written.get(idOf(a.question))?.question, a)
    );
    attempt.status = attempt.pendingReview ? 'completed' : 'graded';

    await attempt.save();
    res.json({
      message: attempt.pendingReview
        ? 'Marks saved. Some essays still need marking.'
        : `Marking complete: ${attempt.score}/${attempt.totalPoints}`,
      attempt,
      passed: attempt.pendingReview ? undefined : hasPassed(exam, attempt.percentage)
    });
  } catch (error) {
    console.error('Grading error:', error);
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
// Shared with the monitor routes so a stopped exam is marked the same way.
module.exports.finalizeAttempt = finalizeAttempt;
