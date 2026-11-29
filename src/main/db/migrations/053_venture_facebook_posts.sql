-- Etsy listings that are shared as photo posts on Facebook Pages. Kept apart from the video Queue on purpose.
-- What beth asked for when she made the draft (read again when the listing is activated).
CREATE TABLE venture_facebook_intents (
  storefront TEXT NOT NULL,
  listing_id TEXT NOT NULL,
  intent_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (storefront, listing_id)
);

-- One row per listing and Facebook Page (brand). status: needs_review, queued, posted, dry_run, blocked, skipped, failed.
CREATE TABLE venture_facebook_posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  storefront TEXT NOT NULL,
  listing_id TEXT NOT NULL,
  brand_id INTEGER NOT NULL,
  page_id TEXT,
  status TEXT NOT NULL,
  post_kind TEXT NOT NULL DEFAULT 'photo_link',
  block_reason TEXT,
  warnings_json TEXT NOT NULL DEFAULT '[]',
  share_url TEXT NOT NULL,
  caption TEXT NOT NULL,
  image TEXT,
  priority INTEGER NOT NULL DEFAULT 50,
  dry_run INTEGER NOT NULL DEFAULT 1,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_try_at TEXT,
  last_error TEXT,
  fb_post_id TEXT,
  fb_post_url TEXT,
  posted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX venture_facebook_posts_listing ON venture_facebook_posts (storefront, listing_id, brand_id);
CREATE INDEX venture_facebook_posts_status ON venture_facebook_posts (status);
