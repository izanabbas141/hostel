-- Money is whole paisa. Totals on an invoice are kept by triggers, so they cannot drift from the lines and payments.

CREATE TABLE plan_items(
  id INTEGER PRIMARY KEY,
  student_id INTEGER NOT NULL REFERENCES students(id),
  kind TEXT NOT NULL CHECK(kind IN ('rent','mess','electricity','laundry','parking','custom','discount')),
  label TEXT NOT NULL,
  billing TEXT NOT NULL CHECK(billing IN ('fixed','metered')),
  prorate INTEGER NOT NULL DEFAULT 0,
  ended_on TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX plan_items_student ON plan_items(student_id);
-- A new price is a new row with its own start date. For metered items the amount is for one unit.
CREATE TABLE plan_prices(
  id INTEGER PRIMARY KEY,
  item_id INTEGER NOT NULL REFERENCES plan_items(id),
  amount INTEGER NOT NULL CHECK(amount>=0),
  starts_on TEXT NOT NULL,
  UNIQUE(item_id,starts_on)
);
-- Meter readings are stored in hundredths of a unit.
CREATE TABLE meter_readings(
  id INTEGER PRIMARY KEY,
  item_id INTEGER NOT NULL REFERENCES plan_items(id),
  month TEXT NOT NULL,
  previous INTEGER NOT NULL CHECK(previous>=0),
  current INTEGER NOT NULL,
  UNIQUE(item_id,month),
  CHECK(current>=previous)
);

CREATE TABLE invoices(
  id INTEGER PRIMARY KEY,
  number INTEGER UNIQUE,
  student_id INTEGER NOT NULL REFERENCES students(id),
  month TEXT NOT NULL,
  days INTEGER,
  issued_on TEXT,
  due_date TEXT,
  state TEXT NOT NULL CHECK(state IN ('Draft','Issued','Cancelled')),
  total INTEGER NOT NULL DEFAULT 0,
  paid INTEGER NOT NULL DEFAULT 0,
  imported INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  CHECK(state!='Issued' OR number IS NOT NULL)
);
-- This is what makes a second monthly run harmless.
CREATE UNIQUE INDEX invoices_once ON invoices(student_id,month) WHERE state!='Cancelled';
CREATE INDEX invoices_month ON invoices(month,state);
CREATE INDEX invoices_due ON invoices(state,due_date);
CREATE INDEX invoices_open ON invoices(student_id,state,month) WHERE state='Issued' AND paid<total;

CREATE TABLE invoice_lines(
  id INTEGER PRIMARY KEY,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id),
  kind TEXT NOT NULL CHECK(kind IN ('rent','mess','electricity','laundry','parking','custom','late_fee','discount')),
  label TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  amount INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  CHECK((kind='discount' AND amount<=0) OR (kind!='discount' AND amount>=0))
);
CREATE INDEX invoice_lines_invoice ON invoice_lines(invoice_id);
CREATE UNIQUE INDEX invoice_one_late_fee ON invoice_lines(invoice_id) WHERE kind='late_fee';

-- Refunds and reversals are negative rows, so the receipt sequence shows every movement of money.
CREATE TABLE payments(
  id INTEGER PRIMARY KEY,
  receipt_no INTEGER NOT NULL UNIQUE,
  student_id INTEGER NOT NULL REFERENCES students(id),
  kind TEXT NOT NULL CHECK(kind IN ('payment','reversal','refund')),
  amount INTEGER NOT NULL,
  paid_on TEXT,
  method TEXT NOT NULL CHECK(method IN ('Cash','Bank transfer','JazzCash','Easypaisa','Deposit','Imported')),
  reference TEXT NOT NULL DEFAULT '',
  received_by INTEGER REFERENCES users(id),
  received_name TEXT NOT NULL,
  reverses_id INTEGER UNIQUE REFERENCES payments(id),
  reason TEXT NOT NULL DEFAULT '',
  request_key TEXT UNIQUE,
  created_at TEXT NOT NULL,
  CHECK((kind='payment' AND amount>0) OR (kind!='payment' AND amount<0)),
  CHECK((kind='reversal')=(reverses_id IS NOT NULL)),
  CHECK(kind='payment' OR reason!=''),
  CHECK(paid_on IS NOT NULL OR method='Imported')
);
CREATE INDEX payments_student ON payments(student_id,id);
CREATE INDEX payments_date ON payments(paid_on);

CREATE TABLE allocations(
  id INTEGER PRIMARY KEY,
  payment_id INTEGER NOT NULL REFERENCES payments(id),
  invoice_id INTEGER NOT NULL REFERENCES invoices(id),
  amount INTEGER NOT NULL CHECK(amount!=0),
  created_at TEXT NOT NULL
);
CREATE INDEX allocations_payment ON allocations(payment_id);
CREATE INDEX allocations_invoice ON allocations(invoice_id);

-- A deposit is money owed to the resident, so it never appears in payments or in an invoice.
CREATE TABLE deposit_entries(
  id INTEGER PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE,
  student_id INTEGER NOT NULL REFERENCES students(id),
  kind TEXT NOT NULL CHECK(kind IN ('received','reversal','dues','deduction','refund')),
  amount INTEGER NOT NULL,
  entry_date TEXT NOT NULL,
  method TEXT NOT NULL DEFAULT '',
  reference TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  recorded_by INTEGER REFERENCES users(id),
  recorded_name TEXT NOT NULL,
  reverses_id INTEGER UNIQUE REFERENCES deposit_entries(id),
  settlement_id INTEGER REFERENCES settlements(id),
  request_key TEXT UNIQUE,
  created_at TEXT NOT NULL,
  CHECK((kind='received' AND amount>0) OR (kind!='received' AND amount<0))
);
CREATE INDEX deposit_entries_student ON deposit_entries(student_id);
CREATE TABLE settlements(
  id INTEGER PRIMARY KEY,
  student_id INTEGER NOT NULL REFERENCES students(id),
  settled_on TEXT NOT NULL,
  deposit INTEGER NOT NULL,
  credit INTEGER NOT NULL,
  dues INTEGER NOT NULL,
  deductions INTEGER NOT NULL,
  refund INTEGER NOT NULL,
  still_due INTEGER NOT NULL,
  method TEXT NOT NULL,
  reference TEXT NOT NULL,
  recorded_by INTEGER REFERENCES users(id),
  recorded_name TEXT NOT NULL,
  request_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);

-- Reversals, discounts and cancellations that need the owner.
CREATE TABLE approvals(
  id INTEGER PRIMARY KEY,
  type TEXT NOT NULL CHECK(type IN ('reverse_payment','reverse_deposit','discount','cancel_invoice')),
  subject_id INTEGER NOT NULL,
  student_id INTEGER NOT NULL REFERENCES students(id),
  amount INTEGER NOT NULL,
  reason TEXT NOT NULL CHECK(reason!=''),
  status TEXT NOT NULL CHECK(status IN ('Pending','Approved','Rejected')),
  requested_by INTEGER NOT NULL REFERENCES users(id),
  requested_at TEXT NOT NULL,
  decided_by INTEGER REFERENCES users(id),
  decided_at TEXT,
  note TEXT NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX approvals_once ON approvals(type,subject_id) WHERE status='Pending';
CREATE INDEX approvals_status ON approvals(status,id);

CREATE TRIGGER line_added AFTER INSERT ON invoice_lines BEGIN
  UPDATE invoices SET total=total+NEW.amount WHERE id=NEW.invoice_id;
  SELECT RAISE(ABORT,'A discount cannot be more than the balance.') FROM invoices WHERE id=NEW.invoice_id AND (total<0 OR total<paid);
  SELECT RAISE(ABORT,'A cancelled invoice cannot change.') FROM invoices WHERE id=NEW.invoice_id AND state='Cancelled';
END;
CREATE TRIGGER allocation_added AFTER INSERT ON allocations BEGIN
  UPDATE invoices SET paid=paid+NEW.amount WHERE id=NEW.invoice_id;
  SELECT RAISE(ABORT,'An invoice cannot be paid more than its total.') FROM invoices WHERE id=NEW.invoice_id AND (paid<0 OR paid>total OR state!='Issued');
  SELECT RAISE(ABORT,'A payment cannot be used twice.') FROM payments p WHERE p.id=NEW.payment_id
    AND (SELECT abs(sum(a.amount)) FROM allocations a WHERE a.payment_id=p.id)>abs(p.amount);
END;
CREATE TRIGGER receipts_have_no_gaps BEFORE INSERT ON payments WHEN NEW.receipt_no!=(SELECT coalesce(max(receipt_no),0)+1 FROM payments) BEGIN SELECT RAISE(ABORT,'Receipt numbers must have no gaps.'); END;
CREATE TRIGGER deposits_have_no_gaps BEFORE INSERT ON deposit_entries WHEN NEW.number!=(SELECT coalesce(max(number),0)+1 FROM deposit_entries) BEGIN SELECT RAISE(ABORT,'Deposit numbers must have no gaps.'); END;
CREATE TRIGGER deposit_not_negative AFTER INSERT ON deposit_entries WHEN (SELECT sum(amount) FROM deposit_entries WHERE student_id=NEW.student_id)<0 BEGIN SELECT RAISE(ABORT,'This is more than the deposit held.'); END;

CREATE TRIGGER payments_no_update BEFORE UPDATE ON payments BEGIN SELECT RAISE(ABORT,'Payments cannot be changed. Reverse them instead.'); END;
CREATE TRIGGER payments_no_delete BEFORE DELETE ON payments BEGIN SELECT RAISE(ABORT,'Payments cannot be deleted. Reverse them instead.'); END;
CREATE TRIGGER allocations_no_update BEFORE UPDATE ON allocations BEGIN SELECT RAISE(ABORT,'Payments cannot be changed.'); END;
CREATE TRIGGER allocations_no_delete BEFORE DELETE ON allocations BEGIN SELECT RAISE(ABORT,'Payments cannot be deleted.'); END;
CREATE TRIGGER lines_no_update BEFORE UPDATE ON invoice_lines BEGIN SELECT RAISE(ABORT,'Invoice lines cannot be changed.'); END;
CREATE TRIGGER lines_no_delete BEFORE DELETE ON invoice_lines BEGIN SELECT RAISE(ABORT,'Invoice lines cannot be deleted.'); END;
CREATE TRIGGER invoices_no_delete BEFORE DELETE ON invoices BEGIN SELECT RAISE(ABORT,'Invoices cannot be deleted.'); END;
CREATE TRIGGER deposits_no_update BEFORE UPDATE ON deposit_entries BEGIN SELECT RAISE(ABORT,'Deposit records cannot be changed.'); END;
CREATE TRIGGER deposits_no_delete BEFORE DELETE ON deposit_entries BEGIN SELECT RAISE(ABORT,'Deposit records cannot be deleted.'); END;
CREATE TRIGGER settlements_no_update BEFORE UPDATE ON settlements BEGIN SELECT RAISE(ABORT,'Settlements cannot be changed.'); END;
CREATE TRIGGER settlements_no_delete BEFORE DELETE ON settlements BEGIN SELECT RAISE(ABORT,'Settlements cannot be deleted.'); END;

-- Each version 1 fee becomes one invoice, and one opening payment when anything was received.
-- The old records did not say when a fee was due or a payment arrived, so both dates stay empty.
INSERT INTO invoices(id,number,student_id,month,state,imported,created_at)
  SELECT id,row_number() OVER (ORDER BY month,id),student_id,month,'Issued',1,strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM fees;
INSERT INTO invoice_lines(invoice_id,kind,label,detail,amount,created_at)
  SELECT id,'custom','Monthly fee','Imported',amount,strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM fees ORDER BY month,id;
INSERT INTO payments(id,receipt_no,student_id,kind,amount,method,reference,received_name,created_at)
  SELECT row_number() OVER (ORDER BY month,id),row_number() OVER (ORDER BY month,id),student_id,'payment',paid,'Imported',reference,'Imported',strftime('%Y-%m-%dT%H:%M:%fZ','now')
  FROM fees WHERE paid>0 ORDER BY month,id;
INSERT INTO allocations(payment_id,invoice_id,amount,created_at)
  SELECT row_number() OVER (ORDER BY month,id),id,paid,strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM fees WHERE paid>0 ORDER BY month,id;

-- The original rows stay as a read-only record.
ALTER TABLE fees RENAME TO fees_v1;
DROP INDEX fees_month;
CREATE TRIGGER fees_v1_no_insert BEFORE INSERT ON fees_v1 BEGIN SELECT RAISE(ABORT,'These are the original version 1 records.'); END;
CREATE TRIGGER fees_v1_no_update BEFORE UPDATE ON fees_v1 BEGIN SELECT RAISE(ABORT,'These are the original version 1 records.'); END;
CREATE TRIGGER fees_v1_no_delete BEFORE DELETE ON fees_v1 BEGIN SELECT RAISE(ABORT,'These are the original version 1 records.'); END;
