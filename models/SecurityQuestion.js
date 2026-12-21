const mongoose = require('mongoose');

// Kept apart from User so the answer hash can never ride along in a user list.
const securityQuestionSchema = new mongoose.Schema({
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    unique: true
  },
  question: String,
  answerHash: String,
  // Wrong guesses since windowStart.
  attempts: { type: Number, default: 0 },
  windowStart: Date
});

module.exports = mongoose.model('SecurityQuestion', securityQuestionSchema);
