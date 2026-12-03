/**
 * Apply a fixed-window attempt bucket per IP and account identity. Login uses
 * the normalized, length-capped email; password changes use req.user.id because
 * requireAuth runs first. The first admitted request fixes the expiry, and each
 * admitted request consumes an attempt. Expired buckets are pruned on
 * later requests; once 10,000 live keys exist, unseen keys are rejected instead
 * of growing the map. A rejected request gets 429 and Retry-After without
 * reaching the route handler.
 */
// Buckets are process-local; use Express's req.ip rather than parsing a client-provided forwarding header.
function authRateLimit(limit = 15, windowMs = 15 * 60 * 1000) {
  const attempts = new Map();
  return (req, res, next) => {
    const now = Date.now();
    for (const [key, bucket] of attempts) if (bucket.until <= now) attempts.delete(key);
    const identity = req.user?.id ?? String(req.body?.email || '').trim().toLowerCase().slice(0, 120);
    const key = `${req.ip}:${identity}`;
    const bucket = attempts.get(key) || { count: 0, until: now + windowMs };
    if (bucket.count >= limit || attempts.size >= 10000 && !attempts.has(key)) {
      res.set('Retry-After', String(Math.ceil((bucket.until - now) / 1000)));
      return res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many attempts. Please try again later.' } });
    }
    bucket.count++; attempts.set(key, bucket); next();
  };
}
module.exports = { authRateLimit };
