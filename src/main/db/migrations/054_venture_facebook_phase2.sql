-- Carousels (several pictures) and shop posts (roundups, sales, countdowns, tips that are not about one listing).
ALTER TABLE venture_facebook_posts ADD COLUMN images_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE venture_facebook_posts ADD COLUMN title TEXT;
ALTER TABLE venture_facebook_posts ADD COLUMN refs_json TEXT NOT NULL DEFAULT '[]';
