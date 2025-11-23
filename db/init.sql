    -- ─────────────────────────────────────────
--  GuardGate — database schema
-- ─────────────────────────────────────────

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- API clients that consume the gateway
CREATE TABLE clients (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  name        VARCHAR(255) NOT NULL,
  api_key     VARCHAR(64)  UNIQUE NOT NULL,
  is_active   BOOLEAN      DEFAULT true,
  created_at  TIMESTAMPTZ  DEFAULT NOW()
);

-- Route definitions: path prefix → upstream URL + rate limit config
CREATE TABLE routes (
  id           UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  path_prefix  VARCHAR(255) NOT NULL UNIQUE,
  upstream_url TEXT         NOT NULL,

  -- Which algorithm to use for this route
  algorithm    VARCHAR(20)  DEFAULT 'sliding_window'
               CHECK (algorithm IN ('sliding_window', 'token_bucket')),

  -- Sliding window: max requests allowed in window_ms
  rate_limit   INTEGER      DEFAULT 100,
  window_ms    INTEGER      DEFAULT 60000,

  -- Token bucket: bucket capacity + refill speed (tokens per second)
  refill_rate  FLOAT        DEFAULT 2.0,

  is_active    BOOLEAN      DEFAULT true,
  created_at   TIMESTAMPTZ  DEFAULT NOW()
);

-- Per-client overrides — a specific client can get a different limit on a route
CREATE TABLE client_route_overrides (
  id          UUID     PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id   UUID     NOT NULL REFERENCES clients(id)  ON DELETE CASCADE,
  route_id    UUID     NOT NULL REFERENCES routes(id)   ON DELETE CASCADE,
  algorithm   VARCHAR(20) CHECK (algorithm IN ('sliding_window', 'token_bucket')),
  rate_limit  INTEGER,
  window_ms   INTEGER,
  refill_rate FLOAT,
  UNIQUE (client_id, route_id)
);

-- Request audit log for analytics and debugging
CREATE TABLE request_logs (
  id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id    UUID        REFERENCES clients(id),
  route_id     UUID        REFERENCES routes(id),
  path         TEXT        NOT NULL,
  method       VARCHAR(10) NOT NULL,
  status_code  INTEGER,
  rate_limited BOOLEAN     DEFAULT false,
  latency_ms   INTEGER,
  created_at   TIMESTAMPTZ DEFAULT NOW()
);

-- ─── Indexes ───────────────────────────────
CREATE INDEX idx_clients_api_key         ON clients(api_key);
CREATE INDEX idx_routes_path_prefix      ON routes(path_prefix);
CREATE INDEX idx_logs_client_id          ON request_logs(client_id);
CREATE INDEX idx_logs_created_at         ON request_logs(created_at);
CREATE INDEX idx_logs_rate_limited       ON request_logs(rate_limited);

-- ─── Seed data ─────────────────────────────
INSERT INTO clients (name, api_key) VALUES
  ('Dev Client Alpha', 'gg-alpha-dev-key-001'),
  ('Dev Client Beta',  'gg-beta-dev-key-002');

-- Route using sliding window (strict burst control)
INSERT INTO routes (path_prefix, upstream_url, algorithm, rate_limit, window_ms) VALUES
  ('/api', 'http://httpbin.org', 'sliding_window', 10, 60000);

-- Route using token bucket (steady throughput with burst tolerance)
INSERT INTO routes (path_prefix, upstream_url, algorithm, rate_limit, refill_rate) VALUES
  ('/search', 'http://httpbin.org', 'token_bucket', 5, 1.0);

-- Give Alpha a higher limit on /api
INSERT INTO client_route_overrides (client_id, route_id, rate_limit, window_ms)
SELECT c.id, r.id, 50, 60000
FROM   clients c, routes r
WHERE  c.name = 'Dev Client Alpha'
AND    r.path_prefix = '/api';