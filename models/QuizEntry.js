const mongoose = require('mongoose');

// A student's one try at one day's quiz.
const quizEntrySchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  day: { type: Number, required: true },
  // Chosen option per question; -1 if left blank.
  answers: [Number],
  score: Number,
  startedAt: { type: Date, default: Date.now },
  submittedAt: Date,
  // Time taken, used to separate equal scores.
  seconds: Number
});

quizEntrySchema.index({ user: 1, day: 1 }, { unique: true });
quizEntrySchema.index({ day: 1 });

module.exports = mongoose.model('QuizEntry', quizEntrySchema);
