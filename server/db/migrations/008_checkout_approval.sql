-- Staff prepare a check-out. It becomes a settlement only when the owner approves it.
-- The figures are kept exactly as prepared, so the owner approves what they saw. The decision itself is in approvals.
CREATE TABLE checkouts(
  id INTEGER PRIMARY KEY,
  student_id INTEGER NOT NULL REFERENCES students(id),
  settled_on TEXT,
  deposit INTEGER NOT NULL,
  credit INTEGER NOT NULL,
  dues INTEGER NOT NULL,
  deductions INTEGER NOT NULL,
  refund INTEGER NOT NULL CHECK(refund>=0),
  still_due INTEGER NOT NULL,
  items TEXT NOT NULL CHECK(json_valid(items)),
  method TEXT NOT NULL,
  reference TEXT NOT NULL,
  prepared_by INTEGER NOT NULL REFERENCES users(id),
  prepared_name TEXT NOT NULL,
  request_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);
CREATE INDEX checkouts_student ON checkouts(student_id);
CREATE TRIGGER checkouts_no_update BEFORE UPDATE ON checkouts BEGIN SELECT RAISE(ABORT,'A prepared check-out cannot be changed.'); END;
CREATE TRIGGER checkouts_no_delete BEFORE DELETE ON checkouts BEGIN SELECT RAISE(ABORT,'A prepared check-out cannot be deleted.'); END;

-- SQLite cannot change a CHECK, so the table is rebuilt with one more type. Nothing refers to it.
CREATE TABLE approvals_new(
  id INTEGER PRIMARY KEY,
  type TEXT NOT NULL CHECK(type IN ('reverse_payment','reverse_deposit','discount','cancel_invoice','check_out')),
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
INSERT INTO approvals_new SELECT id,type,subject_id,student_id,amount,reason,status,requested_by,requested_at,decided_by,decided_at,note FROM approvals;
DROP TABLE approvals;
ALTER TABLE approvals_new RENAME TO approvals;
CREATE UNIQUE INDEX approvals_once ON approvals(type,subject_id) WHERE status='Pending';
CREATE UNIQUE INDEX approvals_one_checkout ON approvals(student_id) WHERE type='check_out' AND status='Pending';
CREATE INDEX approvals_status ON approvals(status,id);

-- The database itself refuses a settlement that an owner did not approve, or that differs from what was approved.
ALTER TABLE settlements ADD COLUMN checkout_id INTEGER REFERENCES checkouts(id);
CREATE UNIQUE INDEX settlements_checkout ON settlements(checkout_id);
CREATE TRIGGER settlement_needs_owner BEFORE INSERT ON settlements WHEN NOT EXISTS(
  SELECT 1 FROM checkouts c JOIN approvals a ON a.type='check_out' AND a.subject_id=c.id AND a.status='Approved' JOIN users u ON u.id=a.decided_by AND u.role='owner'
  WHERE c.id=NEW.checkout_id AND c.student_id=NEW.student_id AND c.deposit=NEW.deposit AND c.credit=NEW.credit AND c.dues=NEW.dues AND c.deductions=NEW.deductions AND c.refund=NEW.refund AND c.still_due=NEW.still_due)
BEGIN SELECT RAISE(ABORT,'The owner must approve this check-out first.'); END;
CREATE TRIGGER deposit_out_needs_settlement BEFORE INSERT ON deposit_entries WHEN NEW.kind IN ('dues','deduction','refund') AND NEW.settlement_id IS NULL
BEGIN SELECT RAISE(ABORT,'A deposit is only paid out by a check-out settlement.'); END;
