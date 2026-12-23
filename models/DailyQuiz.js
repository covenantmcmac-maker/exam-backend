const mongoose = require('mongoose');

// One set per day, the same for everyone. Questions are copied in, so editing
// or deleting a question later cannot change anyone's score.
const dailyQuizSchema = new mongoose.Schema({
  day: { type: Number, required: true, unique: true },
  questions: [
    {
      question: { type: mongoose.Schema.Types.ObjectId, ref: 'Question' },
      text: String,
      options: [String],
      correct: Number,
      explanation: String
    }
  ]
});

module.exports = mongoose.model('DailyQuiz', dailyQuizSchema);
