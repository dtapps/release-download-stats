CREATE TABLE IF NOT EXISTS npm_download_cache (
  cache_key TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_npm_download_cache_updated_at
  ON npm_download_cache(updated_at);
