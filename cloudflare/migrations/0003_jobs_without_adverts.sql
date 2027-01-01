-- The daily run no longer opens each advert: almost none names the exact site, and each one is an extra request.
ALTER TABLE jobs DROP COLUMN advert_zone;
ALTER TABLE jobs DROP COLUMN detail_checked;
