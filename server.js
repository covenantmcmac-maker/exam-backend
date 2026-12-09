const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const dotenv = require('dotenv');
const path = require('path');

// Load environment variables
dotenv.config();

// Create express app
const app = express();

// Middleware
// Browsers block any origin not listed here. Native mobile builds send no
// Origin header and are unaffected, but every browser-based client needs an
// entry — including the local dev servers below.
//
// Deploying the web app to a NEW domain? Add it here and redeploy, or login
// will fail on the live site. `npm run check:deploy <url>` verifies this.
app.use(cors({
  origin: [
    'http://localhost:3000',   // Create React App dev server
    'http://localhost:8081',   // Expo web dev server (npm run web)
    'http://localhost:8080',   // local PWA preview (npm run serve:pwa)
    'https://macmultimediaexams.netlify.app'
  ],
  credentials: true
}));
// `verify` keeps the raw body so Paystack webhook signatures can be checked
// against exactly what the gateway sent.
app.use(express.json({
  verify: (req, res, buf) => {
    req.rawBody = buf;
  }
}));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// Connect to MongoDB
//
// Connection tuning matters under burst load. With ~250 students starting an
// exam at once, the default driver pool (maxPoolSize: 100) plus a MongoDB
// Atlas free/shared tier (M0 = 100 connections TOTAL for the whole cluster)
// is exhausted almost immediately — every extra instance Render spins up
// keeps its own pool, so you blow past the cluster cap and clients see
// "cannot connect to server". We raise the pool, force IPv4 (avoids DNS
// lookup hangs on some hosts), and set timeouts so a slow query fails fast
// instead of pinning a pooled connection forever and starving everyone.
const mongooseOptions = {
  // IMPORTANT for free/shared Atlas tiers (M0 = 100 connections TOTAL for the
  // whole cluster): keep this well under the cap, and run a SINGLE Render
  // instance. If you run 2 instances each with a pool of 50 you'll hit the
  // cluster cap and clients see "cannot connect". 50 leaves headroom on M0 for
  // other transient connections (mongoose internal, etc.).
  maxPoolSize: 50,
  minPoolSize: 2,             // a couple of warm connections, not 10
  maxIdleTimeMS: 30000,       // recycle idle sockets
  serverSelectionTimeoutMS: 10000,
  socketTimeoutMS: 30000,     // release a stuck connection faster under load
  family: 4                   // use IPv4 only
};
mongoose.connect(process.env.MONGODB_URI, mongooseOptions)
  .then(() => console.log('✅ MongoDB Connected Successfully'))
  .catch(err => console.log('❌ MongoDB Connection Error:', err));

// Surface transient pool/connection errors instead of failing silently.
mongoose.connection.on('error', err => {
  console.error('❌ MongoDB connection error:', err.message);
});

// Test route
app.get('/', (req, res) => {
  res.json({ message: 'Exam Platform API is running!' });
});

// Public app config (currency, defaults, payment mode — no secrets).
app.get('/api/config', async (req, res) => {
  try {
    const paystack = require('./services/paystack');
    const { getPlatformConfig, sanitizePlatformConfig } = require('./services/platform-config');
    const platformConfig = sanitizePlatformConfig(await getPlatformConfig());
    const studentRegistrationFee = platformConfig.studentRegistrationFee;

    res.json({
      ...paystack.publicConfig(),
      studentRegistrationFee,
      studentRegistrationFeeActive: studentRegistrationFee > 0,
      applyRegistrationFeeToExistingStudents:
        platformConfig.applyRegistrationFeeToExistingStudents,
    });
  } catch (error) {
    console.error('Config error:', error);
    res.status(500).json({ message: 'Error loading configuration' });
  }
});

// Routes
app.use('/api/auth', require('./routes/auth'));
app.use('/api/questions', require('./routes/questions'));
app.use('/api/exams', require('./routes/exams'));
app.use('/api/attempts', require('./routes/attempts'));
app.use('/api/admin', require('./routes/admin'));
app.use('/api/payments', require('./routes/payments'));

// Error handling
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({ message: 'Something went wrong!' });
});

// Start server
const PORT = process.env.PORT || 5000;
const server = app.listen(PORT, () => {
  console.log(`🚀 Server running on http://localhost:${PORT}`);
});

// Keep-alive tuning so Render's proxy doesn't drop long-lived connections
// mid-exam (Render's idle timeout is ~55s; stay just under it).
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;