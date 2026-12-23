const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const userSchema = new mongoose.Schema({
  name: {
    type: String,
    required: [true, 'Name is required'],
    trim: true
  },
  email: {
    type: String,
    required: [true, 'Email is required'],
    unique: true,
    lowercase: true,
    trim: true
  },
  password: {
    type: String,
    required: [true, 'Password is required'],
    minlength: 6
  },
  role: {
    type: String,
    enum: ['student', 'teacher', 'admin'],
    default: 'student'
  },
  // Optional for legacy accounts; new student/teacher registrations validate it.
  school: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'School'
  },
  // Platform-unique student identifier used as an alternate login credential.
  matricNumber: {
    type: String,
    trim: true,
    uppercase: true
  },
  // 'paid' = normal access, 'free' = admin granted free access to this user.
  // Free access waives the ONE-TIME REGISTRATION FEE only; exam entry and
  // answer-review fees are still charged.
  accessType: {
    type: String,
    enum: ['paid', 'free'],
    default: 'paid'
  },
  // Subscription flag kept in sync with accessType by the admin endpoints:
  // isPaid=true mirrors accessType='paid', isPaid=false mirrors 'free'.
  // Self-registered teachers wait here until an admin approves them. Accounts
  // created before approval existed have no value and stay approved.
  // Tokens issued before this are rejected (set by a password reset).
  sessionsValidAfter: Date,
  // Last request from the app, for the admin's "users online" list.
  lastSeenAt: Date,
  teacherStatus: {
    type: String,
    enum: ['pending', 'approved']
  },
  isPaid: {
    type: Boolean,
    default: true
  },
  mustChangePassword: {
    type: Boolean,
    default: false
  },
  createdAt: {
    type: Date,
    default: Date.now
  }
});

userSchema.index({ matricNumber: 1 }, { unique: true, sparse: true });

// Keep the two representations of paid/free access in sync, so a document
// saved through either field (or an older mobile client) stays consistent.
userSchema.pre('validate', function(next) {
  if (this.isModified('accessType')) {
    this.isPaid = this.accessType === 'paid';
  } else if (this.isModified('isPaid')) {
    this.accessType = this.isPaid ? 'paid' : 'free';
  }
  next();
});

// Hash password before saving
userSchema.pre('save', async function(next) {
  if (!this.isModified('password')) return next();
  this.password = await bcrypt.hash(this.password, 12);
  next();
});

// Method to check password
userSchema.methods.comparePassword = async function(candidatePassword) {
  return await bcrypt.compare(candidatePassword, this.password);
};

module.exports = mongoose.model('User', userSchema);
