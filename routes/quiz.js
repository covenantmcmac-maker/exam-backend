const router = require('express').Router();
const crypto = require('crypto');
const Question = require('../models/Question');
const DailyQuiz = require('../models/DailyQuiz');
const QuizEntry = require('../models/QuizEntry');
const User = require('../models/User');
const { auth, authorize } = require('../middleware/auth');
const { today, shift, periodRange, streakFrom } = require('../services/quiz-dates');

const SIZE = 5;
const TOP = 10;
// The quiz can be played any time; only days from this one count for prizes.
const LEADERBOARD_START = Number(process.env.LEADERBOARD_START ?? 20270104);

/** Only questions moved to Past Questions, with exactly one right option. */
async function eligibleQuestions() {
  const list = await Question.find({
    isPastQuestion: true,
    questionType: { $in: ['multiple-choice', 'true-false'] }
  }).select('questionText options explanation').lean();
  return list.filter(
    q => q.options?.length >= 2 && q.options.filter(o => o.isCorrect).length === 1
  );
}

/** Today's set, made on first request. null if there are not enough questions. */
async function todaysQuiz() {
  const day = today();
  const existing = await DailyQuiz.findOne({ day }).lean();
  if (existing) return existing;

  const pool = await eligibleQuestions();
  if (pool.length < SIZE) return null;
  // Avoid the last 30 days' questions while enough others remain.
  const recent = new Set(
    (await DailyQuiz.find({ day: { $gte: shift(-30) } }).lean())
      .flatMap(quiz => quiz.questions.map(q => String(q.question)))
  );
  const fresh = pool.filter(q => !recent.has(String(q._id)));
  const from = fresh.length >= SIZE ? fresh : pool;
  for (let i = from.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [from[i], from[j]] = [from[j], from[i]];
  }
  try {
    await DailyQuiz.create({
      day,
      questions: from.slice(0, SIZE).map(q => ({
        question: q._id,
        text: q.questionText,
        options: q.options.map(o => o.text),
        correct: q.options.findIndex(o => o.isCorrect),
        explanation: q.explanation || ''
      }))
    });
  } catch (error) {
    // Someone else made it at the same moment.
    if (error.code !== 11000) throw error;
  }
  return DailyQuiz.findOne({ day }).lean();
}

/** Each student sees the options in their own order, so letters can't be passed round. */
function asked(quiz, userId) {
  return quiz.questions.map((q, i) => ({
    text: q.text,
    options: q.options
      .map((text, id) => ({
        id,
        text,
        rank: crypto.createHash('sha256').update(`${userId}:${quiz.day}:${i}:${id}`).digest('hex')
      }))
      .sort((a, b) => a.rank.localeCompare(b.rank))
      .map(({ id, text }) => ({ id, text }))
  }));
}

const route = (handler) => async (req, res) => {
  try {
    await handler(req, res);
  } catch (error) {
    console.error('Quiz error:', error);
    res.status(500).json({ message: 'Something went wrong with the daily quiz' });
  }
};
const students = authorize('student');

/** Where the student stands today. Questions are only sent once they start. */
router.get('/today', auth, students, route(async (req, res) => {
  const day = today();
  const [quiz, mine] = await Promise.all([
    todaysQuiz(),
    QuizEntry.find({ user: req.user._id }).sort({ day: -1 }).limit(400).lean()
  ]);
  const entry = mine.find(e => e.day === day);
  const finished = mine.filter(e => e.submittedAt);

  // Answers are shown the next day, so they cannot be passed on for a prize.
  const last = finished.find(e => e.day < day);
  const lastQuiz = last && await DailyQuiz.findOne({ day: last.day }).lean();

  res.json({
    available: !!quiz,
    started: !!entry,
    done: !!entry?.submittedAt,
    score: entry?.submittedAt ? entry.score : null,
    total: SIZE,
    streak: streakFrom(finished.map(e => e.day)),
    questions: quiz && entry && !entry.submittedAt ? asked(quiz, req.user._id) : null,
    previous: lastQuiz ? {
      day: last.day,
      score: last.score,
      questions: lastQuiz.questions.map((q, i) => ({
        text: q.text,
        correct: q.options[q.correct],
        yours: q.options[last.answers[i]] ?? null,
        explanation: q.explanation
      }))
    } : null
  });
}));

router.post('/start', auth, students, route(async (req, res) => {
  const quiz = await todaysQuiz();
  if (!quiz) return res.status(404).json({ message: 'There is no quiz today.' });
  const filter = { user: req.user._id, day: quiz.day };
  let entry = await QuizEntry.findOne(filter);
  if (entry?.submittedAt) return res.status(409).json({ message: "You have done today's quiz." });
  if (!entry) {
    try {
      entry = await QuizEntry.create(filter);
    } catch (error) {
      if (error.code !== 11000) throw error;
    }
  }
  res.json({ day: quiz.day, questions: asked(quiz, req.user._id) });
}));

router.post('/submit', auth, students, route(async (req, res) => {
  const { day, answers } = req.body;
  if (day !== today()) {
    return res.status(409).json({ message: "That quiz has closed. Today's quiz is ready." });
  }
  const quiz = await DailyQuiz.findOne({ day }).lean();
  const entry = quiz && await QuizEntry.findOne({ user: req.user._id, day });
  if (!entry) return res.status(400).json({ message: 'Start the quiz first.' });
  if (entry.submittedAt) return res.status(409).json({ message: "You have done today's quiz." });

  const chosen = quiz.questions.map((q, i) => {
    const pick = Array.isArray(answers) ? answers[i] : null;
    return Number.isInteger(pick) && pick >= 0 && pick < q.options.length ? pick : -1;
  });
  const score = chosen.filter((pick, i) => pick === quiz.questions[i].correct).length;
  const now = new Date();
  // Only an unsubmitted entry is updated, so two quick taps cannot score twice.
  const saved = await QuizEntry.findOneAndUpdate(
    { _id: entry._id, submittedAt: { $exists: false } },
    {
      $set: {
        answers: chosen,
        score,
        submittedAt: now,
        seconds: Math.round((now - new Date(entry.startedAt)) / 1000)
      }
    },
    { new: true }
  );
  if (!saved) return res.status(409).json({ message: "You have done today's quiz." });
  res.json({ score, total: quiz.questions.length });
}));

const shortName = (name) => {
  const parts = String(name || '').trim().split(/\s+/);
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.` : parts[0];
};

/** Most points first; equal points go to whoever took less time. */
router.get('/leaderboard', auth, route(async (req, res) => {
  const period = ['week', 'month', 'semester'].includes(req.query.period) ? req.query.period : 'week';
  const range = periodRange(period, req.query.previous === 'true');
  const isAdmin = req.user.role === 'admin';

  const totals = await QuizEntry.aggregate([
    { $match: { day: { $gte: Math.max(range.from, LEADERBOARD_START), $lte: range.to }, submittedAt: { $exists: true } } },
    { $group: { _id: '$user', points: { $sum: '$score' }, seconds: { $sum: '$seconds' }, days: { $sum: 1 } } },
    { $sort: { points: -1, seconds: 1 } }
  ]);

  const users = await User.find({ _id: { $in: totals.map(t => t._id) } })
    .select('name email matricNumber school')
    .populate('school', 'name')
    .lean();
  const byId = new Map(users.map(u => [String(u._id), u]));
  // Removing an account (a duplicate, say) moves everyone below it up.
  const ranked = totals.filter(t => byId.has(String(t._id)));
  const myIndex = ranked.findIndex(t => String(t._id) === String(req.user._id));

  const row = (t, index) => {
    const u = byId.get(String(t._id));
    return {
      rank: index + 1,
      name: isAdmin ? u.name : shortName(u.name),
      school: u.school?.name || '',
      points: t.points,
      days: t.days,
      seconds: t.seconds,
      me: index === myIndex,
      // Only the admin gets what is needed to contact a winner.
      ...(isAdmin ? { email: u.email, matricNumber: u.matricNumber || '' } : {})
    };
  };

  res.json({
    period,
    ...range,
    // Set only while the competition has not begun.
    startsOn: today() < LEADERBOARD_START ? LEADERBOARD_START : null,
    players: ranked.length,
    rows: ranked.slice(0, TOP).map(row),
    mine: myIndex >= 0 ? row(ranked[myIndex], myIndex) : null,
    ...(isAdmin ? { eligibleQuestions: (await eligibleQuestions()).length } : {})
  });
}));

module.exports = router;
