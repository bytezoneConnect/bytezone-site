ALTER TABLE website_analytics_events
  ADD COLUMN event_type TEXT NOT NULL DEFAULT 'page_view'
  CHECK (event_type IN ('page_view', 'market_inquiry'));

ALTER TABLE website_analytics_events ADD COLUMN market_item_id TEXT;
ALTER TABLE website_analytics_events ADD COLUMN market_item_name TEXT;
ALTER TABLE website_analytics_events
  ADD COLUMN listed_price_mwk INTEGER
  CHECK (listed_price_mwk IS NULL OR listed_price_mwk > 0);

CREATE INDEX IF NOT EXISTS website_analytics_market_time_idx
  ON website_analytics_events(event_type, occurred_at);
