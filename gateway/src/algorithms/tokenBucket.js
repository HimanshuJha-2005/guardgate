const { getRedis } = require('../config/redis');

// ─────────────────────────────────────────────────────────────────────────────
//  Token Bucket
//
//  How it works:
//    Each client gets a "bucket" with a maximum capacity of N tokens.
//    Tokens drip in at a fixed refillRate (tokens/second).  Every request
//    costs 1 token.  If the bucket is empty the request is denied.
//
//    Bucket state stored in a Redis hash:
//      tb:{clientId}:{routeId}  →  { tokens: <float>, last_refill: <epoch_s> }
//
//  Atomicity (same reason as sliding window):
//    Read → compute → write must happen without interruption, so we use Lua.
//    Redis executes the whole script as a single unit.
//
//  Sliding window vs token bucket — when to pick which:
//    Sliding window  → "I want to limit total volume per time period."
//                      Good for: strict API quotas, billing-based limits.
//                      Drawback: bursty at the start of each window.
//
//    Token bucket    → "I want steady throughput but allow short bursts."
//                      Good for: UX-friendly throttling, upload rate limits.
//                      Drawback: a client can sit idle and then send capacity
//                      requests all at once (intentional, but can surprise ops).
// ─────────────────────────────────────────────────────────────────────────────

const TOKEN_BUCKET_LUA = `
local key         = KEYS[1]
local capacity    = tonumber(ARGV[1])
local refill_rate = tonumber(ARGV[2])   -- tokens added per second
local now         = tonumber(ARGV[3])   -- current time in seconds (float)

-- Load existing bucket state
local data        = redis.call('HMGET', key, 'tokens', 'last_refill')
local tokens      = tonumber(data[1])
local last_refill = tonumber(data[2])

-- First-ever request: initialise bucket to full capacity
if tokens == nil then
  tokens      = capacity
  last_refill = now
end

-- Refill: add tokens proportional to elapsed time, capped at capacity
local elapsed   = math.max(0, now - last_refill)
local new_tokens = math.min(capacity, tokens + elapsed * refill_rate)

if new_tokens >= 1 then
  -- Consume one token and persist updated state
  new_tokens = new_tokens - 1
  redis.call('HMSET', key, 'tokens', new_tokens, 'last_refill', now)
  redis.call('EXPIRE', key, 3600)
  return {1, math.floor(new_tokens), capacity}   -- {allowed, remaining, capacity}
else
  -- Not enough tokens — still update refill timestamp so time isn't lost
  redis.call('HMSET', key, 'tokens', new_tokens, 'last_refill', now)
  redis.call('EXPIRE', key, 3600)
  return {0, 0, capacity}                        -- {denied, 0, capacity}
end
`;

/**
 * Check whether a request is allowed under the token bucket policy.
 *
 * @param {string} clientId    - UUID of the authenticated client
 * @param {string} routeId     - UUID of the matched route
 * @param {number} capacity    - maximum token capacity (= max burst size)
 * @param {number} refillRate  - tokens added per second
 * @returns {{ allowed: boolean, remaining: number, capacity: number, retryAfterMs: number }}
 */
async function tokenBucket(clientId, routeId, capacity, refillRate) {
  const redis = getRedis();
  const now   = Date.now() / 1000; // seconds with ms precision
  const key   = `tb:${clientId}:${routeId}`;

  const [allowed, remaining, cap] = await redis.eval(
    TOKEN_BUCKET_LUA,
    1,           // number of KEYS
    key,         // KEYS[1]
    capacity,    // ARGV[1]
    refillRate,  // ARGV[2]
    now,         // ARGV[3]
  );

  // If denied, tell the client how many ms until one token refills
  const retryAfterMs = allowed
    ? 0
    : Math.ceil((1 / refillRate) * 1000);

  return {
    allowed:      Boolean(allowed),
    remaining:    Number(remaining),
    capacity:     Number(cap),
    retryAfterMs,
    algorithm:    'token_bucket',
  };
}

module.exports = { tokenBucket };