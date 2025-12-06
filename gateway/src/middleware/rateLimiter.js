const { findByPath, resolveConfig } = require('../models/route');
const { slidingWindow } = require('../algorithms/slidingWindow');
const { tokenBucket }   = require('../algorithms/tokenBucket');

/**
 * Rate limiter middleware
 *
 * 1. Matches the request path to a route
 * 2. Resolves the effective config (route defaults + any client override)
 * 3. Runs the appropriate algorithm
 * 4. Sets standard rate limit headers
 * 5. Either passes the request through (next) or returns 429
 */
async function rateLimit(req, res, next) {
  try {
    // ── 1. Route match ──────────────────────────────────────────────────────
    const route = await findByPath(req.path);
    if (!route) {
      // No route config → pass through without rate limiting
      return next();
    }

    // ── 2. Resolve config (apply client overrides) ──────────────────────────
    const config = await resolveConfig(route, req.client.id);
    req.route  = route;   // expose to downstream middleware/logger

    // ── 3. Run algorithm ────────────────────────────────────────────────────
    let result;

    if (config.algorithm === 'token_bucket') {
      result = await tokenBucket(
        req.client.id,
        route.id,
        config.rate_limit,   // capacity
        config.refill_rate,  // tokens/second
      );
    } else {
      // Default: sliding_window
      result = await slidingWindow(
        req.client.id,
        route.id,
        config.rate_limit,
        config.window_ms,
      );
    }

    // ── 4. Set standard rate limit response headers ─────────────────────────
    res.set('X-RateLimit-Algorithm', result.algorithm);
    res.set('X-RateLimit-Limit',     config.rate_limit);

    if (result.algorithm === 'sliding_window') {
      res.set('X-RateLimit-Remaining', Math.max(0, config.rate_limit - result.count));
      res.set('X-RateLimit-Window-Ms', config.window_ms);
    } else {
      res.set('X-RateLimit-Remaining', result.remaining);
    }

    // ── 5. Allow or deny ────────────────────────────────────────────────────
    if (!result.allowed) {
      const retryAfterSec = Math.ceil(result.retryAfterMs / 1000);
      res.set('Retry-After', retryAfterSec);

      return res.status(429).json({
        error:       'Too Many Requests',
        algorithm:    result.algorithm,
        retryAfterMs: result.retryAfterMs,
        message:     `Rate limit exceeded. Retry after ${retryAfterSec}s.`,
      });
    }

    next();
  } catch (err) {
    console.error('[RateLimit] error:', err.message);
    // Fail open: if rate limiting breaks, don't take down the whole gateway
    next();
  }
}

module.exports = { rateLimit };