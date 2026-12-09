-- Optional advertised standard ticket range. Not inventory or an SEO offer.
ALTER TABLE hub_events ADD COLUMN ticket_price TEXT DEFAULT NULL;
