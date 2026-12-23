const mongoose = require('mongoose');

// A student business the admin has approved and listed, usually for a fee.
const businessSchema = new mongoose.Schema({
  name: { type: String, required: true },
  description: { type: String, default: '' },
  category: { type: String, default: '' },
  // Digits only, with country code, ready for a wa.me link.
  whatsapp: { type: String, required: true },
  // data:image/...;base64 — resized in the browser before upload.
  photo: String,
  photoVersion: { type: Number, default: 0 },
  featured: { type: Boolean, default: false },
  isActive: { type: Boolean, default: true },
  expiresAt: { type: Date, required: true },
  views: { type: Number, default: 0 },
  taps: { type: Number, default: 0 },
  createdAt: { type: Date, default: Date.now }
});

module.exports = mongoose.model('Business', businessSchema);
