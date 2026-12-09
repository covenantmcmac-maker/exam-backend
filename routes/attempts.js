const router = require('express').Router();
const ExamAttempt = require('../models/ExamAttempt');
const Exam = require('../models/Exam');
const Question = require('../models/Question');
const { auth, authorize } = require('../middleware/auth');
const { requireEntryPayment, requireReviewAccess } = require('../services/payment-access');

function getQuestionId(value) {
  if (!value) return '';
  if (value._id) return value._id.toString();
  return value.toString();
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

// SAVE ANSWER (single)
// Cheap targeted update via arrayFilters instead of loading the whole attempt
// document and re-saving it on every keystroke. On a throttled/shared Atlas
// tier this is the difference between surviving 250 students and timing out.
router.patch('/:attemptId/answer', auth, async (req, res) => {
  try {
    const { questionId, selectedOption, textAnswer } = req.body;

    const result = await ExamAttempt.updateOne(
      {
        _id: req.params.attemptId,
        student: req.user._id,
        status: 'in-progress',
        'answers.question': questionId
      },
      {
        $set: {
          'answers.$.selectedOption': selectedOption,
          'answers.$.textAnswer': textAnswer
        }
      }
    );

    if (result.matchedCount === 0) {
      return res.status(404).json({ message: 'Active attempt not found' });
    }

    res.json({ message: 'Answer saved' });
  } catch (error) {
    res.status(500).json({ message: 'Error saving answer' });
  }
});

// SAVE ANSWERS (batch)
// The mobile client flushes ALL current answers in one request every ~15s
// (and again right before submit). This collapses dozens of per-question
// writes into a single DB operation per student per interval, which is what
// makes a free/shared Atlas tier usable for a large cohort.
router.patch('/:attemptId/answers', auth, async (req, res) => {
  try {
    const { answers } = req.body; // [{ questionId, selectedOption, textAnswer }]

    if (!Array.isArray(answers)) {
      return res.status(400).json({ message: 'answers array required' });
    }

    // One read to get the canonical answers array (preserves question refs,
    // pointsEarned, isCorrect), then overlay the client's selections.
    const attempt = await ExamAttempt.findOne({
      _id: req.params.attemptId,
      student: req.user._id,
      status: 'in-progress'
    });

    if (!attempt) {
      return res.status(404).json({ message: 'Active attempt not found' });
    }

    const byId = new Map(
      answers.map(a => [a.questionId?.toString(), a])
    );

    const next = attempt.answers.map(a => {
      const upd = byId.get(a.question?.toString());
      return {
        question: a.question,
        selectedOption: upd ? upd.selectedOption : a.selectedOption,
        textAnswer: upd ? upd.textAnswer : a.textAnswer,
        isCorrect: a.isCorrect,
        pointsEarned: a.pointsEarned
      };
    });

    await ExamAttempt.updateOne(
      { _id: attempt._id },
      { $set: { answers: next } }
    );

    res.json({ message: 'Answers saved' });
  } catch (error) {
    res.status(500).json({ message: 'Error saving answers' });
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

    // Fetch every question needed for scoring in ONE query instead of one
    // per answer (N+1). With 50 questions that turns 50 serial DB round-trips
    // into 1 — the previous loop could take 20s+ on a shared Atlas tier and
    // blow past the client's 20s timeout even with a single student.
    const questionIds = attempt.answers
      .map(a => a.question)
      .filter(Boolean);
    const questions = await Question.find({ _id: { $in: questionIds } });
    const questionMap = new Map(
      questions.map(q => [q._id.toString(), q])
    );

    let totalScore = 0;

    for (let i = 0; i < attempt.answers.length; i++) {
      const answer = attempt.answers[i];
      const question = questionMap.get(answer.question?.toString());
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
    attempt.status = 'completed';
    attempt.completedAt = new Date();
    attempt.timeSpent = Math.floor(
      (attempt.completedAt - attempt.startedAt) / 1000
    );

    await attempt.save();

    // Check if teacher wants to show results
    if (exam.settings.showResults) {
      res.json({
        message: 'Exam submitted successfully',
        showResults: true,
        allowReview: !!exam.settings.allowReview,
        attemptId: attempt._id,
        score: attempt.score,
        totalPoints: attempt.totalPoints,
        percentage: attempt.percentage.toFixed(2),
        timeSpent: attempt.timeSpent,
        passed: attempt.score >= exam.settings.passingMarks
      });
    } else {
      res.json({
        message: 'Exam submitted successfully',
        showResults: false,
        allowReview: !!exam.settings.allowReview,
        attemptId: attempt._id,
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

// ANSWER REVIEW
// Students may review a completed attempt only when the teacher allowed it on
// the paper, and only once the review fee (if any) is paid. Exam owners
// (teacher/admin) always may, and never pay.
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
      questions
    };

    if (exam.settings.showResults !== false) {
      payload.score = attempt.score;
      payload.totalPoints = attempt.totalPoints;
      payload.percentage = attempt.percentage;
      payload.passed = attempt.score >= exam.settings.passingMarks;
    }

    res.json(payload);
  } catch (error) {
    console.error('Review error:', error);
    res.status(500).json({ message: 'Error loading review' });
  }
});

// MANUAL GRADE
router.patch('/:attemptId/grade', auth, authorize('teacher', 'admin'), async (req, res) => {
  try {
    const { grades } = req.body;

    const attempt = await ExamAttempt.findById(req.params.attemptId);
    if (!attempt) {
      return res.status(404).json({ message: 'Attempt not found' });
    }

    let additionalScore = 0;

    for (const grade of grades) {
      const answerIndex = attempt.answers.findIndex(
        a => a.question.toString() === grade.questionId
      );
      if (answerIndex !== -1) {
        attempt.answers[answerIndex].pointsEarned = grade.pointsEarned;
        attempt.answers[answerIndex].isCorrect = grade.pointsEarned > 0;
        additionalScore += grade.pointsEarned;
      }
    }

    attempt.score += additionalScore;
    attempt.percentage = (attempt.score / attempt.totalPoints) * 100;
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