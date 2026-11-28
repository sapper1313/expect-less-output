-- Etsy listings made through the draft route (by beth or the owner). Only these may be activated through the API.
CREATE TABLE venture_beth_drafts (
  storefront TEXT NOT NULL,
  listing_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (storefront, listing_id)
);
