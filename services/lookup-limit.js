/**
 * Caps account searches from one network, so nobody can run through lists of
 * matric numbers. Kept in memory: a restart clears it, which is acceptable.
 * The cap is high because a whole class may share one school Wi-Fi address.
 */
const LIMIT = 100;
const WINDOW_MS = 10 * 60 * 1000;
const seen = new Map();

// Render sits behind Cloudflare, which sets cf-connecting-ip to the real caller.
const clientAddress = (req) =>
  req.headers['cf-connecting-ip']
  || String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()
  || req.socket.remoteAddress;

/** True if this search is allowed; counts it either way. */
function allowLookup(req) {
  const now = Date.now();
  if (seen.size > 5000) {
    for (const [key, entry] of seen) if (now - entry.start > WINDOW_MS) seen.delete(key);
  }
  const key = clientAddress(req);
  let entry = seen.get(key);
  if (!entry || now - entry.start > WINDOW_MS) {
    entry = { start: now, count: 0 };
    seen.set(key, entry);
  }
  entry.count += 1;
  return entry.count <= LIMIT;
}

module.exports = { allowLookup, LIMIT };
