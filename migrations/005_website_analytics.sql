CREATE TABLE IF NOT EXISTS website_analytics_events (
  event_id TEXT PRIMARY KEY,
  visitor_digest TEXT NOT NULL,
  session_digest TEXT NOT NULL,
  page_path TEXT NOT NULL,
  source_category TEXT NOT NULL CHECK (source_category IN ('direct', 'search', 'social', 'referral')),
  device_category TEXT NOT NULL CHECK (device_category IN ('mobile', 'tablet', 'desktop')),
  country_code TEXT,
  occurred_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS website_analytics_time_idx
  ON website_analytics_events(occurred_at);
CREATE INDEX IF NOT EXISTS website_analytics_visitor_time_idx
  ON website_analytics_events(visitor_digest, occurred_at);
CREATE INDEX IF NOT EXISTS website_analytics_path_time_idx
  ON website_analytics_events(page_path, occurred_at);

CREATE TABLE IF NOT EXISTS website_analytics_metadata (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
