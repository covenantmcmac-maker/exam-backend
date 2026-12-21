const mongoose = require('mongoose');

const schoolSchema = new mongoose.Schema({
  name: {
    type: String,
    required: [true, 'School name is required'],
    trim: true,
    maxlength: 120
  },
  normalizedName: {
    type: String,
    required: true,
    unique: true,
    select: false
  },
  isActive: {
    type: Boolean,
    default: true
  },
  createdAt: {
    type: Date,
    default: Date.now
  }
});

schoolSchema.pre('validate', function() {
  if (this.name) this.normalizedName = this.name.trim().toLowerCase();
});

module.exports = mongoose.model('School', schoolSchema);
