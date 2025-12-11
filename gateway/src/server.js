const express = require('express');
const { authenticate }   = require('./middleware/auth');
const { rateLimit }      = require('./middleware/rateLimiter');
const { requestLogger }  = require('./middleware/logger');
const adminRoutes         = require('./routes/admin');
const gatewayRoutes       = require('./routes/gateway');

function createServer() {
  const app = express();

  app.use(express.json());
  app.disable('x-powered-by');

  // ── Health check (no auth — used by Docker) ──────────────────────────────
  app.get('/health', (req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  // ── Admin API (no rate limiting — internal use only) ────────────────────
  // In production you'd put this behind a separate internal network / VPN.
  app.use('/admin', adminRoutes);

  // ── Gateway pipeline: auth → rate limit → log → proxy ───────────────────
  app.use(authenticate);   // 1. validate API key, attach req.client
  app.use(rateLimit);      // 2. check rate limit, set headers
  app.use(requestLogger);  // 3. async audit log after response
  app.use(gatewayRoutes);  // 4. proxy to upstream

  // ── Unhandled errors ─────────────────────────────────────────────────────
  app.use((err, req, res, _next) => {
    console.error('[Server] unhandled error:', err);
    res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}

module.exports = { createServer };