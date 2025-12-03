const { getRedis } = require('../config/redis');

// ─────────────────────────────────────────────────────────────────────────────
//  Sliding Window Counter
//
//  How it works:
//    - Each request is stored in a Redis sorted set (ZSET) keyed by
//      `sw:{clientId}:{routeId}`.  The score is the request timestamp (ms).
//    - On every incoming request we:
//        1. Remove all members whose score < (now - windowMs)  → expire old
//        2. Count remaining members                             → current load
//        3. If count < limit → add this request and ALLOW
//           If count ≥ limit → DENY with 429
//
//  Why a Lua script?
//    Steps 1-3 must be atomic. Without Lua, two concurrent requests that both
//    read count=limit-1 would both be allowed, breaking the guarantee.
//    Redis executes Lua atomically (single-threaded) so no race condition.
//
//  Trade-offs vs fixed window:
//    Fixed window: a burst at the end of window N and start of window N+1 lets
//    2× limit through in 1 second. Sliding window prevents that by always
//    looking at the past `windowMs` milliseconds from *now*.
// ─────────────────────────────────────────────────────────────────────────────

const SLIDING_WINDOW_LUA = `
local key          = KEYS[1]
local window_start = ARGV[1]   -- earliest timestamp still in window (ms)
local now          = ARGV[2]   -- current timestamp (ms)
local limit        = tonumber(ARGV[3])
local ttl_seconds  = tonumber(ARGV[4])

-- 1. Evict entries outside the window
redis.call('ZREMRANGEBYSCORE', key, '-inf', window_start)

-- 2. Count requests still in the window
local count = redis.call('ZCARD', key)

-- 3. Admit or reject
if count < limit then
  -- Unique member = "<timestamp>-<random>" to support multiple req/ms
  local member = now .. '-' .. redis.call('INCR', key .. ':seq')
  redis.call('ZADD', key, now, member)
  redis.call('EXPIRE', key, ttl_seconds)
  return {1, count + 1, limit}   -- {allowed, current_count, limit}
else
  redis.call('EXPIRE', key, ttl_seconds)
  return {0, count, limit}       -- {denied,  current_count, limit}
end
`;

/**
 * Check whether a request is allowed under the sliding window policy.
 *
 * @param {string} clientId  - UUID of the authenticated client
 * @param {string} routeId   - UUID of the matched route
 * @param {number} limit     - max requests per window
 * @param {number} windowMs  - window duration in milliseconds
 * @returns {{ allowed: boolean, count: number, limit: number, retryAfterMs: number }}
 */
async function slidingWindow(clientId, routeId, limit, windowMs) {
  const redis = getRedis();
  const now         = Date.now();
  const windowStart = now - windowMs;
  const ttlSeconds  = Math.ceil(windowMs / 1000);
  const key         = `sw:${clientId}:${routeId}`;

  const [allowed, count] = await redis.eval(
    SLIDING_WINDOW_LUA,
    1,            // number of KEYS
    key,          // KEYS[1]
    windowStart,  // ARGV[1]
    now,          // ARGV[2]
    limit,        // ARGV[3]
    ttlSeconds,   // ARGV[4]
  );

  // If denied, tell the client how long to wait.
  // We look at the oldest entry in the ZSET — as soon as it falls out of the
  // window, a slot opens up.
  let retryAfterMs = 0;
  if (!allowed) {
    const oldest = await redis.zrange(key, 0, 0, 'WITHSCORES');
    if (oldest.length === 2) {
      const oldestTimestamp = parseInt(oldest[1], 10);
      retryAfterMs = Math.max(0, windowMs - (now - oldestTimestamp));
    }
  }

  return {
    allowed:      Boolean(allowed),
    count:        Number(count),
    limit,
    retryAfterMs,
    algorithm:    'sliding_window',
  };
}

module.exports = { slidingWindow };