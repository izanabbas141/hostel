-- What the public website shows. The owner edits it on the Website page, and nothing appears until it is published.
CREATE TABLE site_types(id INTEGER PRIMARY KEY,kind TEXT NOT NULL CHECK(kind IN ('Hostel','Flat')),name TEXT NOT NULL,description TEXT NOT NULL DEFAULT '',features TEXT NOT NULL DEFAULT '',
  price INTEGER CHECK(price>0),show_price INTEGER NOT NULL DEFAULT 0,published INTEGER NOT NULL DEFAULT 0,sort INTEGER NOT NULL DEFAULT 0);
CREATE TABLE site_items(id INTEGER PRIMARY KEY,kind TEXT NOT NULL CHECK(kind IN ('facility','rule','faq')),title TEXT NOT NULL,body TEXT NOT NULL DEFAULT '',published INTEGER NOT NULL DEFAULT 0,sort INTEGER NOT NULL DEFAULT 0);
CREATE TABLE site_photos(id INTEGER PRIMARY KEY,type_id INTEGER REFERENCES site_types(id) ON DELETE SET NULL,caption TEXT NOT NULL,width INTEGER NOT NULL,height INTEGER NOT NULL,hero INTEGER NOT NULL DEFAULT 0,sort INTEGER NOT NULL DEFAULT 0,added_at TEXT NOT NULL);
CREATE UNIQUE INDEX site_photos_hero ON site_photos(hero) WHERE hero=1;
CREATE TABLE site_photo_files(photo_id INTEGER NOT NULL REFERENCES site_photos(id) ON DELETE CASCADE,width INTEGER NOT NULL,format TEXT NOT NULL CHECK(format IN ('avif','webp')),name TEXT NOT NULL UNIQUE,PRIMARY KEY(photo_id,width,format)) WITHOUT ROWID;
ALTER TABLE units ADD COLUMN type_id INTEGER REFERENCES site_types(id) ON DELETE SET NULL;
DROP VIEW stored_files;
CREATE VIEW stored_files AS SELECT name FROM files UNION ALL SELECT name FROM uploads UNION ALL SELECT name FROM site_photo_files;

-- The words of the earlier website, kept as drafts. The owner publishes the ones that are true.
INSERT INTO site_types(kind,name,description,features,sort) VALUES
  ('Hostel','Single Room','Private, practical accommodation for focused living.','Private room'||char(10)||'Study table'||char(10)||'Wardrobe',1),
  ('Hostel','Shared Room','A comfortable shared setup with the essentials close at hand.','Shared accommodation'||char(10)||'Study area'||char(10)||'Wardrobe',2),
  ('Hostel','Premium Room','Extra space and refined furniture for a more elevated stay.','Spacious room'||char(10)||'Study or work area'||char(10)||'Wardrobe',3),
  ('Flat','Studio Flat','A compact independent setup for flexible everyday living.','Bedroom area'||char(10)||'Kitchen'||char(10)||'Bathroom',4),
  ('Flat','1-Bed Flat','A balanced one-bedroom layout with room to live independently.','Bedroom'||char(10)||'Living area'||char(10)||'Kitchen'||char(10)||'Bathroom',5),
  ('Flat','2-Bed Flat','A spacious option with separate bedrooms and a comfortable living area.','Two bedrooms'||char(10)||'Living room'||char(10)||'Kitchen'||char(10)||'Bathroom',6);
INSERT INTO site_items(kind,title,body,sort) VALUES
  ('facility','24/7 security','',1),('facility','High-speed Wi-Fi','',2),('facility','Furnished rooms','',3),('facility','Power backup','',4),('facility','Regular cleaning','',5),('facility','Parking','Subject to availability.',6),
  ('facility','Dining area','',7),('facility','Common spaces','',8),('facility','Maintenance support','',9),('facility','Study areas','',10);
