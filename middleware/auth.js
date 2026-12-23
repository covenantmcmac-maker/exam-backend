const jwt = require('jsonwebtoken');
const User = require('../models/User');

/** Note activity at most once a minute, without delaying the request. */
function touchLastSeen(user) {
  if (user.lastSeenAt && Date.now() - new Date(user.lastSeenAt).getTime() < 60000) return;
  Promise.resolve(User.updateMany({ _id: user._id }, { $set: { lastSeenAt: new Date() } }))
    .catch(err => console.error('Last seen update failed:', err.message));
}

async function resolveUserFromAuthHeader(req) {
  const token = req.header('Authorization')?.replace('Bearer ', '');
  if (!token) return { token: null, user: null, error: null, decoded: null };

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.id).select('-password');
    if (!user) {
      return { token, user: null, error: 'User not found', decoded };
    }
    const validAfter = user.sessionsValidAfter
      ? Math.floor(new Date(user.sessionsValidAfter).getTime() / 1000)
      : 0;
    if (decoded.iat < validAfter) {
      return { token, user: null, error: 'Your password changed. Please sign in again.', decoded };
    }
    touchLastSeen(user);
    return { token, user, error: null, decoded };
  } catch {
    return { token, user: null, error: 'Token is not valid', decoded: null };
  }
}

function isProfileComplete(user) {
  if (user.role === 'admin') return true;
  if (!user.school) return false;
  return user.role !== 'student' || Boolean(user.matricNumber?.trim());
}

function isAwaitingApproval(user) {
  return user?.role === 'teacher' && user.teacherStatus === 'pending';
}

const APPROVAL_PENDING = {
  code: 'TEACHER_APPROVAL_PENDING',
  message: 'Your teacher account is waiting for admin approval. You can sign in once it is approved.'
};

function createAuth({ allowIncomplete = false } = {}) {
  return async (req, res, next) => {
    const { token, user, error, decoded } = await resolveUserFromAuthHeader(req);

    if (!token) {
      return res.status(401).json({ message: 'No token, access denied' });
    }
    if (!user) {
      return res.status(401).json({ message: error || 'Token is not valid' });
    }

    if (isAwaitingApproval(user)) {
      return res.status(403).json(APPROVAL_PENDING);
    }

    const guestSession = decoded?.guestSession === true;
    if (!allowIncomplete && !guestSession && !isProfileComplete(user)) {
      return res.status(403).json({
        code: 'PROFILE_COMPLETION_REQUIRED',
        message: 'Complete your profile details before continuing'
      });
    }

    req.user = user;
    req.isGuestSession = guestSession;
    next();
  };
}

const auth = createAuth();
const authAllowIncomplete = createAuth({ allowIncomplete: true });

const optionalAuth = async (req, res, next) => {
  const { user } = await resolveUserFromAuthHeader(req);
  if (user && !isAwaitingApproval(user)) req.user = user;
  next();
};

// Check if user has required role
const authorize = (...roles) => {
  return (req, res, next) => {
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({
        message: `Access denied. Required role: ${roles.join(' or ')}`
      });
    }
    next();
  };
};

module.exports = { auth, authAllowIncomplete, optionalAuth, authorize, isProfileComplete, isAwaitingApproval, APPROVAL_PENDING };
