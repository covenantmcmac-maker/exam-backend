const mongoose = require('mongoose');

const examAttemptSchema = new mongoose.Schema({
  exam: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Exam',
    required: true
  },
  student: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  answers: [
    {
      question: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Question'
      },
      selectedOption: Number,
      textAnswer: String,
      isCorrect: Boolean,
      // Set once a teacher has marked this answer by hand.
      graded: Boolean,
      pointsEarned: {
        type: Number,
        default: 0
      },
      timeTaken: Number
    }
  ],
  securityViolations: {
    count: {
      type: Number,
      default: 0
    },
    events: [
      {
        reason: String,
        occurredAt: {
          type: Date,
          default: Date.now
        }
      }
    ],
    autoSubmitted: {
      type: Boolean,
      default: false
    }
  },
  // Set when a teacher or admin ended the exam. Blocks a restart.
  stoppedAt: Date,
  stoppedByName: String,
  stopReason: String,
  // True while any essay answer is still waiting for a teacher.
  pendingReview: Boolean,
  score: {
    type: Number,
    default: 0
  },
  totalPoints: Number,
  percentage: Number,
  status: {
    type: String,
    enum: [
      'in-progress',
      'completed',
      'timed-out',
      'graded'
    ],
    default: 'in-progress'
  },
  startedAt: {
    type: Date,
    default: Date.now
  },
  completedAt: Date,
  timeSpent: Number,
  // Immutable audit trail for safe-mode policy violations.
  violations: [{
    type: { type: String, enum: ['copy', 'screenshot', 'app-background', 'paste', 'print-screen'] },
    occurredAt: { type: Date, default: Date.now }
  }],
  forcedSubmission: { type: Boolean, default: false }
});

// Results screens look attempts up by exam.
examAttemptSchema.index({ exam: 1, status: 1 });

module.exports = mongoose.model('ExamAttempt', examAttemptSchema);
