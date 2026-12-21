const mongoose = require('mongoose');

// One live reset code per user. Only a hash of the code is stored.
const passwordResetSchema = new mongoose.Schema({
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    unique: true
  },
  codeHash: String,
  expiresAt: Date,
  attempts: { type: Number, default: 0 },
  sentAt: Date,
  // Caps how many codes one account can request per day.
  windowStart: Date,
  sentCount: { type: Number, default: 0 }
});

module.exports = mongoose.model('PasswordReset', passwordResetSchema);
