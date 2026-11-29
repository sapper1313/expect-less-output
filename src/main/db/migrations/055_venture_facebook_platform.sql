-- Instagram posts share the table with Facebook ones. One row per listing, brand and platform.
ALTER TABLE venture_facebook_posts ADD COLUMN platform TEXT NOT NULL DEFAULT 'facebook';
