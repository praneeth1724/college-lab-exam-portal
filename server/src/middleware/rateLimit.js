/**
 * Lightweight, zero-dependency, memory-bounded sliding-window rate limiter
 * designed for 100% offline LAN deployments.
 */
function createRateLimiter({ windowMs, max, keyFn, message, skipFn }) {
  const buckets = new Map();

  const cleanupInterval = setInterval(() => {
    const cutoff = Date.now() - windowMs;
    for (const [key, timestamps] of buckets.entries()) {
      const active = timestamps.filter((t) => t > cutoff);
      if (active.length === 0) {
        buckets.delete(key);
      } else {
        buckets.set(key, active);
      }
    }
  }, Math.max(30_000, windowMs));

  if (typeof cleanupInterval.unref === 'function') {
    cleanupInterval.unref();
  }

  function checkAndRecord(key) {
    const now = Date.now();
    const cutoff = now - windowMs;
    const prev = (buckets.get(key) || []).filter((t) => t > cutoff);
    if (prev.length >= max) {
      const retryAfterSec = Math.max(1, Math.ceil((prev[0] + windowMs - now) / 1000));
      return { allowed: false, retryAfterSec };
    }
    prev.push(now);
    buckets.set(key, prev);
    return { allowed: true, remaining: Math.max(0, max - prev.length) };
  }

  function resetKey(key) {
    buckets.delete(key);
  }

  function middleware(req, res, next) {
    if (skipFn && skipFn(req)) return next();
    const key = keyFn(req);
    const result = checkAndRecord(key);
    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSec));
      return res.status(429).json({
        error: message || 'Too many requests. Please wait and try again.',
        retry_after_seconds: result.retryAfterSec,
      });
    }
    return next();
  }

  return { middleware, checkAndRecord, resetKey };
}

module.exports = { createRateLimiter };
