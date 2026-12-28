CREATE TABLE IF NOT EXISTS virustotal_cache (
  sha256 TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  fetched_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_virustotal_cache_fetched_at
  ON virustotal_cache(fetched_at);
