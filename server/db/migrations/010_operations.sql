-- Rooms get a building, a floor and numbered beds. A unit's capacity stays equal to its beds in use.
ALTER TABLE units ADD COLUMN building TEXT NOT NULL DEFAULT '';
ALTER TABLE units ADD COLUMN floor TEXT NOT NULL DEFAULT '';
CREATE TABLE beds(id INTEGER PRIMARY KEY,unit_id INTEGER NOT NULL REFERENCES units(id),number INTEGER NOT NULL CHECK(number>0),active INTEGER NOT NULL DEFAULT 1,UNIQUE(unit_id,number));
WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<(SELECT coalesce(max(capacity),0) FROM units))
  INSERT INTO beds(unit_id,number) SELECT u.id,n.i FROM units u JOIN n ON n.i<=u.capacity ORDER BY u.id,n.i;
ALTER TABLE bookings ADD COLUMN bed_id INTEGER REFERENCES beds(id);
ALTER TABLE bookings ADD COLUMN moved_from INTEGER REFERENCES bookings(id);
CREATE INDEX bookings_bed ON bookings(bed_id,start,end);

-- Each earlier booking takes the lowest bed that is free for its whole stay, in order of arrival.
-- A booking that fits no single bed keeps its room and has no bed until staff choose one.
CREATE TEMP TABLE placing(id INTEGER PRIMARY KEY,booking_id INTEGER NOT NULL);
CREATE TEMP TRIGGER place AFTER INSERT ON placing BEGIN
  UPDATE bookings SET bed_id=(SELECT d.id FROM beds d WHERE d.unit_id=bookings.unit_id AND NOT EXISTS(
    SELECT 1 FROM bookings x WHERE x.bed_id=d.id AND x.id!=bookings.id AND x.start<bookings.end AND x.end>bookings.start) ORDER BY d.number LIMIT 1) WHERE id=NEW.booking_id;
END;
INSERT INTO placing(booking_id) SELECT id FROM bookings WHERE status IN ('Confirmed','Completed') ORDER BY status='Confirmed' DESC,start,id;
DROP TRIGGER place;
DROP TABLE placing;

CREATE TRIGGER booking_bed_new BEFORE INSERT ON bookings WHEN NEW.bed_id IS NOT NULL BEGIN
  SELECT RAISE(ABORT,'That bed is in another room.') WHERE NOT EXISTS(SELECT 1 FROM beds WHERE id=NEW.bed_id AND unit_id=NEW.unit_id);
  SELECT RAISE(ABORT,'That bed is already taken for these dates.') WHERE NEW.status='Confirmed' AND EXISTS(SELECT 1 FROM bookings x WHERE x.bed_id=NEW.bed_id AND x.status='Confirmed' AND x.start<NEW.end AND x.end>NEW.start);
END;
CREATE TRIGGER booking_bed_change BEFORE UPDATE ON bookings WHEN NEW.bed_id IS NOT NULL BEGIN
  SELECT RAISE(ABORT,'That bed is in another room.') WHERE NOT EXISTS(SELECT 1 FROM beds WHERE id=NEW.bed_id AND unit_id=NEW.unit_id);
  SELECT RAISE(ABORT,'That bed is already taken for these dates.') WHERE NEW.status='Confirmed' AND EXISTS(SELECT 1 FROM bookings x WHERE x.bed_id=NEW.bed_id AND x.id!=NEW.id AND x.status='Confirmed' AND x.start<NEW.end AND x.end>NEW.start);
END;

-- The CNIC is stored encrypted. Only its last four digits can be read without the key.
CREATE TABLE resident_profiles(
  student_id INTEGER PRIMARY KEY REFERENCES students(id) ON DELETE CASCADE,
  cnic_sealed TEXT,cnic_last4 TEXT,
  guardian_name TEXT NOT NULL DEFAULT '',guardian_relation TEXT NOT NULL DEFAULT '',guardian_phone TEXT NOT NULL DEFAULT '',
  emergency_name TEXT NOT NULL DEFAULT '',emergency_phone TEXT NOT NULL DEFAULT '',
  institution TEXT NOT NULL DEFAULT '',home_address TEXT NOT NULL DEFAULT '',
  agreement_start TEXT,agreement_end TEXT,CHECK((cnic_sealed IS NULL)=(cnic_last4 IS NULL))
);

ALTER TABLE inquiries ADD COLUMN visit_on TEXT;
ALTER TABLE inquiries ADD COLUMN note TEXT NOT NULL DEFAULT '';
ALTER TABLE inquiries ADD COLUMN student_id INTEGER REFERENCES students(id);

ALTER TABLE staff ADD COLUMN duty TEXT NOT NULL DEFAULT '';
ALTER TABLE staff ADD COLUMN emergency TEXT NOT NULL DEFAULT '';
ALTER TABLE staff ADD COLUMN address TEXT NOT NULL DEFAULT '';
ALTER TABLE staff ADD COLUMN notes TEXT NOT NULL DEFAULT '';

CREATE TABLE complaints(
  id INTEGER PRIMARY KEY,number INTEGER NOT NULL UNIQUE,student_id INTEGER REFERENCES students(id),unit_id INTEGER REFERENCES units(id),
  category TEXT NOT NULL,details TEXT NOT NULL CHECK(details!=''),priority TEXT NOT NULL CHECK(priority IN ('Low','Normal','Urgent')),
  status TEXT NOT NULL CHECK(status IN ('Open','In progress','Resolved')),assigned_to INTEGER REFERENCES staff(id),
  created_by INTEGER REFERENCES users(id),created_name TEXT NOT NULL,created_at TEXT NOT NULL,resolved_at TEXT,request_key TEXT UNIQUE
);
CREATE INDEX complaints_status ON complaints(status,id);
CREATE INDEX complaints_student ON complaints(student_id,id);
CREATE TABLE complaint_notes(id INTEGER PRIMARY KEY,complaint_id INTEGER NOT NULL REFERENCES complaints(id),text TEXT NOT NULL,staff_only INTEGER NOT NULL DEFAULT 0,by_id INTEGER REFERENCES users(id),by_name TEXT NOT NULL,at TEXT NOT NULL);
CREATE INDEX complaint_notes_complaint ON complaint_notes(complaint_id);
CREATE TABLE complaint_costs(expense_id INTEGER PRIMARY KEY REFERENCES expenses(id),complaint_id INTEGER NOT NULL REFERENCES complaints(id));
CREATE INDEX complaint_costs_complaint ON complaint_costs(complaint_id);

-- What a resident says they paid. It counts only after staff approve it and a real payment is recorded.
CREATE TABLE payment_proofs(
  id INTEGER PRIMARY KEY,student_id INTEGER NOT NULL REFERENCES students(id),amount INTEGER NOT NULL CHECK(amount>0),paid_on TEXT NOT NULL,method TEXT NOT NULL CHECK(method IN ('Bank transfer','JazzCash','Easypaisa')),
  reference TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'Waiting' CHECK(status IN ('Waiting','Approved','Rejected')),payment_id INTEGER UNIQUE REFERENCES payments(id),
  note TEXT NOT NULL DEFAULT '',decided_by INTEGER REFERENCES users(id),decided_name TEXT,decided_at TEXT,request_key TEXT NOT NULL UNIQUE,created_at TEXT NOT NULL,
  CHECK((status='Approved')=(payment_id IS NOT NULL)),CHECK((status='Waiting')=(decided_by IS NULL))
);
CREATE INDEX payment_proofs_status ON payment_proofs(status,id);
CREATE INDEX payment_proofs_student ON payment_proofs(student_id,id);
CREATE TRIGGER proofs_decided_once BEFORE UPDATE ON payment_proofs WHEN OLD.status!='Waiting' BEGIN SELECT RAISE(ABORT,'This payment proof was already decided.'); END;
CREATE TRIGGER proofs_no_delete BEFORE DELETE ON payment_proofs BEGIN SELECT RAISE(ABORT,'Payment proofs cannot be deleted.'); END;

-- Photos of documents, complaints and payment proofs. The files are encrypted, like bill photos.
CREATE TABLE uploads(
  id INTEGER PRIMARY KEY,area TEXT NOT NULL CHECK(area IN ('document','complaint','proof')),student_id INTEGER REFERENCES students(id),complaint_id INTEGER REFERENCES complaints(id),proof_id INTEGER REFERENCES payment_proofs(id),
  label TEXT NOT NULL DEFAULT '',name TEXT NOT NULL UNIQUE,bytes INTEGER NOT NULL,added_by INTEGER REFERENCES users(id),added_name TEXT NOT NULL,added_at TEXT NOT NULL,
  CHECK((area='document' AND student_id IS NOT NULL) OR (area='complaint' AND complaint_id IS NOT NULL) OR (area='proof' AND proof_id IS NOT NULL))
);
CREATE INDEX uploads_student ON uploads(student_id);
CREATE INDEX uploads_complaint ON uploads(complaint_id);
CREATE INDEX uploads_proof ON uploads(proof_id);
CREATE TRIGGER uploads_keep BEFORE DELETE ON uploads WHEN OLD.area!='document' BEGIN SELECT RAISE(ABORT,'Only a resident''s documents can be deleted.'); END;
CREATE VIEW stored_files AS SELECT name FROM files UNION ALL SELECT name FROM uploads;

-- One mark for each resident, day and roll call: the night, or a meal.
CREATE TABLE attendance(student_id INTEGER NOT NULL REFERENCES students(id),day TEXT NOT NULL,roll TEXT NOT NULL CHECK(roll IN ('Night','Breakfast','Lunch','Dinner')),
  status TEXT NOT NULL CHECK(status IN ('Present','Absent','Leave')),by_name TEXT NOT NULL,at TEXT NOT NULL,PRIMARY KEY(day,roll,student_id)) WITHOUT ROWID;
CREATE INDEX attendance_student ON attendance(student_id,day);
CREATE TABLE staff_attendance(staff_id INTEGER NOT NULL REFERENCES staff(id),day TEXT NOT NULL,status TEXT NOT NULL CHECK(status IN ('Present','Absent','Leave','Half day')),by_name TEXT NOT NULL,at TEXT NOT NULL,PRIMARY KEY(day,staff_id)) WITHOUT ROWID;
CREATE TABLE leaves(id INTEGER PRIMARY KEY,student_id INTEGER NOT NULL REFERENCES students(id),starts TEXT NOT NULL,ends TEXT NOT NULL,reason TEXT NOT NULL,by_name TEXT NOT NULL,created_at TEXT NOT NULL,cancelled_at TEXT,CHECK(ends>=starts));
CREATE INDEX leaves_dates ON leaves(starts,ends);
CREATE TABLE visitors(id INTEGER PRIMARY KEY,name TEXT NOT NULL,phone TEXT NOT NULL DEFAULT '',student_id INTEGER REFERENCES students(id),purpose TEXT NOT NULL,arrived_at TEXT NOT NULL,left_at TEXT,by_name TEXT NOT NULL);
CREATE INDEX visitors_inside ON visitors(left_at,id);

CREATE TABLE menu(day INTEGER NOT NULL CHECK(day BETWEEN 1 AND 7),meal TEXT NOT NULL CHECK(meal IN ('Breakfast','Lunch','Dinner')),items TEXT NOT NULL,PRIMARY KEY(day,meal)) WITHOUT ROWID;
CREATE TABLE meal_optouts(day TEXT NOT NULL,meal TEXT NOT NULL CHECK(meal IN ('Breakfast','Lunch','Dinner')),student_id INTEGER NOT NULL REFERENCES students(id),by_name TEXT NOT NULL,at TEXT NOT NULL,PRIMARY KEY(day,meal,student_id)) WITHOUT ROWID;
-- Quantities are whole thousandths of the unit, so 2.5 kg is 2500.
CREATE TABLE stock_items(id INTEGER PRIMARY KEY,name TEXT NOT NULL UNIQUE COLLATE NOCASE,unit TEXT NOT NULL,low_at INTEGER NOT NULL DEFAULT 0 CHECK(low_at>=0),active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE stock_moves(id INTEGER PRIMARY KEY,item_id INTEGER NOT NULL REFERENCES stock_items(id),kind TEXT NOT NULL CHECK(kind IN ('Bought','Used','Counted')),quantity INTEGER NOT NULL,note TEXT NOT NULL DEFAULT '',by_name TEXT NOT NULL,at TEXT NOT NULL,request_key TEXT NOT NULL UNIQUE);
CREATE INDEX stock_moves_item ON stock_moves(item_id,quantity);
CREATE TRIGGER stock_not_negative AFTER INSERT ON stock_moves BEGIN SELECT RAISE(ABORT,'There is not that much in stock.') WHERE (SELECT sum(quantity) FROM stock_moves WHERE item_id=NEW.item_id)<0; END;
CREATE TRIGGER stock_moves_no_update BEFORE UPDATE ON stock_moves BEGIN SELECT RAISE(ABORT,'Stock entries cannot be changed. Count the stock instead.'); END;
CREATE TRIGGER stock_moves_no_delete BEFORE DELETE ON stock_moves BEGIN SELECT RAISE(ABORT,'Stock entries cannot be deleted. Count the stock instead.'); END;

CREATE TABLE notices(id INTEGER PRIMARY KEY,title TEXT NOT NULL,body TEXT NOT NULL,audience TEXT NOT NULL CHECK(audience IN ('Everyone','Floor','Resident')),building TEXT NOT NULL DEFAULT '',floor TEXT NOT NULL DEFAULT '',
  student_id INTEGER REFERENCES students(id),ends_on TEXT,by_name TEXT NOT NULL,created_at TEXT NOT NULL,withdrawn_at TEXT,CHECK((audience='Resident')=(student_id IS NOT NULL)),CHECK(audience!='Floor' OR floor!='' OR building!=''));
CREATE TABLE notice_reads(notice_id INTEGER NOT NULL REFERENCES notices(id),student_id INTEGER NOT NULL REFERENCES students(id),at TEXT NOT NULL,PRIMARY KEY(notice_id,student_id)) WITHOUT ROWID;

-- An advance is the hostel's money held by a staff member. It becomes a cost only when it is taken from a salary.
CREATE TABLE staff_advances(id INTEGER PRIMARY KEY,staff_id INTEGER NOT NULL REFERENCES staff(id),amount INTEGER NOT NULL CHECK(amount!=0),day TEXT NOT NULL,method TEXT NOT NULL CHECK(method IN ('Cash','Bank transfer','JazzCash','Easypaisa')),
  expense_id INTEGER REFERENCES expenses(id),note TEXT NOT NULL DEFAULT '',recorded_by INTEGER NOT NULL REFERENCES users(id),recorded_name TEXT NOT NULL,request_key TEXT UNIQUE,created_at TEXT NOT NULL);
CREATE INDEX staff_advances_staff ON staff_advances(staff_id,amount);
CREATE INDEX staff_advances_expense ON staff_advances(expense_id);
CREATE INDEX staff_advances_day ON staff_advances(day);
CREATE TRIGGER advances_not_negative AFTER INSERT ON staff_advances BEGIN SELECT RAISE(ABORT,'This is more than the advance that is left.') WHERE (SELECT sum(amount) FROM staff_advances WHERE staff_id=NEW.staff_id)<0; END;
CREATE TRIGGER advances_no_update BEFORE UPDATE ON staff_advances BEGIN SELECT RAISE(ABORT,'Advances cannot be changed.'); END;
CREATE TRIGGER advances_no_delete BEFORE DELETE ON staff_advances BEGIN SELECT RAISE(ABORT,'Advances cannot be deleted.'); END;
CREATE TRIGGER closed_advances BEFORE INSERT ON staff_advances WHEN substr(NEW.day,1,7)<=(SELECT max(month) FROM month_closes) BEGIN SELECT RAISE(ABORT,'That month is closed. Use a date in an open month.'); END;
DROP VIEW money_moves;
CREATE VIEW money_moves AS
  SELECT paid_on day,method,CASE kind WHEN 'refund' THEN 'refunds' ELSE 'fees' END kind,amount,'payment' source,id source_id FROM payments WHERE method IN ('Cash','Bank transfer','JazzCash','Easypaisa')
  UNION ALL SELECT d.entry_date,CASE WHEN d.method!='' THEN d.method ELSE (SELECT o.method FROM deposit_entries o WHERE o.id=d.reverses_id) END,'deposits',d.amount,'deposit',d.id FROM deposit_entries d WHERE d.kind IN ('received','reversal','refund')
  UNION ALL SELECT paid_on,method,'expenses',-amount,'expense',expense_id FROM expense_payments
  UNION ALL SELECT day,method,'advances',-amount,'advance',id FROM staff_advances
  UNION ALL SELECT moved_on,from_method,'transfers',-amount,'transfer',id FROM transfers
  UNION ALL SELECT moved_on,to_method,'transfers',amount,'transfer',id FROM transfers
  UNION ALL SELECT counted_on,'Cash','counts',difference,'count',id FROM cash_counts WHERE difference!=0;
