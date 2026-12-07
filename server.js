const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const dotenv = require('dotenv');
const path = require('path');

// Load environment variables
dotenv.config();

// Fail fast on missing config instead of crashing cryptically on the
// first request (jwt.sign throws when JWT_SECRET is undefined).
const missing = ['MONGODB_URI', 'JWT_SECRET'].filter((k) => !process.env[k]);
if (missing.length > 0) {
  console.error(`❌ Missing required environment variables: ${missing.join(', ')}`);
  console.error('   Copy .env.example to .env and fill them in (see README.md).');
  process.exit(1);
}

// Create express app
const app = express();

// Middleware
// Browsers block any origin not listed here. Native mobile builds send no
// Origin header and are unaffected, but every browser-based client needs an
// entry — including the local dev servers below.
//
// Deploying the web app to a NEW domain? Set CORS_ORIGINS to a
// comma-separated list of origins and redeploy, or login will fail on the
// live site. `npm run check:deploy <url>` (in mobile/) verifies this.
const DEFAULT_ORIGINS = [
  'http://localhost:3000',   // Create React App dev server
  'http://localhost:8081',   // Expo web dev server (npm run web)
  'http://localhost:8080',   // local PWA preview (npm run serve:pwa)
  'https://macmultimediaexams.netlify.app'
];
const origins = process.env.CORS_ORIGINS
  ? process.env.CORS_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean)
  : DEFAULT_ORIGINS;

app.use(cors({
  origin: origins,
  credentials: true
}));
app.use(express.json({ limit: '1mb' }));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// Connect to MongoDB
mongoose.connect(process.env.MONGODB_URI)
  .then(() => console.log('✅ MongoDB Connected Successfully'))
  .catch(err => console.log('❌ MongoDB Connection Error:', err.message));

// Test route
app.get('/', (req, res) => {
  res.json({ message: 'Exam Platform API is running!' });
});

// Liveness/readiness probe for Render/uptime monitors.
app.get('/health', (req, res) => {
  const db = mongoose.connection.readyState === 1 ? 'connected' : 'disconnected';
  res.status(db === 'connected' ? 200 : 503).json({
    status: db === 'connected' ? 'ok' : 'degraded',
    db
  });
});

// Routes
app.use('/api/auth', require('./routes/auth'));
app.use('/api/questions', require('./routes/questions'));
app.use('/api/exams', require('./routes/exams'));
app.use('/api/attempts', require('./routes/attempts'));
app.use('/api/admin', require('./routes/admin'));

// 404 for unknown API paths
app.use('/api', (req, res) => {
  res.status(404).json({ message: 'Not found' });
});

// Error handling
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({ message: 'Something went wrong!' });
});

// Start server (exported for tests; only listen when run directly)
const PORT = process.env.PORT || 5000;
if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`🚀 Server running on http://localhost:${PORT}`);
  });
}

module.exports = app;
