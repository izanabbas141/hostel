-- Money out. A bill counts as spending on its own date once it is approved. Paying it is a separate record.

CREATE TABLE expense_categories(
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  key TEXT UNIQUE,
  active INTEGER NOT NULL DEFAULT 1
);
INSERT INTO expense_categories(name,key) VALUES('Groceries and mess',NULL),('Salaries','salaries'),('Electricity',NULL),('Gas',NULL),('Water',NULL),('Internet',NULL),('Generator fuel',NULL),
  ('Building rent',NULL),('Maintenance',NULL),('Cleaning',NULL),('Security',NULL),('Furniture',NULL),('Taxes',NULL),('Other',NULL);

CREATE TABLE vendors(id INTEGER PRIMARY KEY,name TEXT NOT NULL UNIQUE COLLATE NOCASE,phone TEXT NOT NULL DEFAULT '',notes TEXT NOT NULL DEFAULT '');

CREATE TABLE staff(id INTEGER PRIMARY KEY,name TEXT NOT NULL,job TEXT NOT NULL,phone TEXT NOT NULL DEFAULT '',joined_on TEXT NOT NULL,left_on TEXT);
CREATE TABLE staff_salaries(id INTEGER PRIMARY KEY,staff_id INTEGER NOT NULL REFERENCES staff(id),amount INTEGER NOT NULL CHECK(amount>0),starts_on TEXT NOT NULL,UNIQUE(staff_id,starts_on));

CREATE TABLE recurring_bills(
  id INTEGER PRIMARY KEY,
  label TEXT NOT NULL,
  category_id INTEGER NOT NULL REFERENCES expense_categories(id),
  vendor_id INTEGER REFERENCES vendors(id),
  amount INTEGER CHECK(amount>0),
  due_day INTEGER NOT NULL CHECK(due_day BETWEEN 1 AND 28),
  first_month TEXT NOT NULL,
  last_month TEXT
);

CREATE TABLE expenses(
  id INTEGER PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE,
  spent_on TEXT NOT NULL,
  due_date TEXT,
  vendor_id INTEGER REFERENCES vendors(id),
  description TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  total INTEGER NOT NULL CHECK(total!=0),
  paid INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK(status IN ('Pending','Approved','Rejected')),
  -- Paid at the time of entry. The money is recorded only when the expense is approved.
  pay_method TEXT CHECK(pay_method IN ('Cash','Bank transfer','JazzCash','Easypaisa')),
  pay_on TEXT,
  pay_reference TEXT NOT NULL DEFAULT '',
  recurring_id INTEGER REFERENCES recurring_bills(id),
  recurring_month TEXT,
  staff_id INTEGER REFERENCES staff(id),
  salary_month TEXT,
  reverses_id INTEGER REFERENCES expenses(id),
  reversed INTEGER NOT NULL DEFAULT 0,
  entered_by INTEGER NOT NULL REFERENCES users(id),
  entered_name TEXT NOT NULL,
  entered_at TEXT NOT NULL,
  decided_by INTEGER REFERENCES users(id),
  decided_name TEXT,
  decided_at TEXT,
  decision_note TEXT NOT NULL DEFAULT '',
  request_key TEXT UNIQUE,
  CHECK((total<0)=(reverses_id IS NOT NULL)),
  CHECK((pay_method IS NULL)=(pay_on IS NULL)),
  CHECK((staff_id IS NULL)=(salary_month IS NULL)),
  CHECK((recurring_id IS NULL)=(recurring_month IS NULL)),
  CHECK((status='Pending')=(decided_by IS NULL))
);
CREATE INDEX expenses_date ON expenses(spent_on,status);
CREATE INDEX expenses_status ON expenses(status,spent_on);
CREATE INDEX expenses_vendor ON expenses(vendor_id,spent_on);
CREATE INDEX expenses_open ON expenses(due_date) WHERE status='Approved' AND paid<total AND reversed=0;
CREATE UNIQUE INDEX expenses_one_reversal ON expenses(reverses_id) WHERE status!='Rejected';
CREATE UNIQUE INDEX expenses_one_recurring ON expenses(recurring_id,recurring_month) WHERE status!='Rejected' AND reversed=0 AND reverses_id IS NULL;
CREATE UNIQUE INDEX expenses_one_salary ON expenses(staff_id,salary_month) WHERE status!='Rejected' AND reversed=0 AND reverses_id IS NULL;

-- One bill can be split between categories.
CREATE TABLE expense_lines(id INTEGER PRIMARY KEY,expense_id INTEGER NOT NULL REFERENCES expenses(id),category_id INTEGER NOT NULL REFERENCES expense_categories(id),amount INTEGER NOT NULL CHECK(amount!=0),note TEXT NOT NULL DEFAULT '');
CREATE INDEX expense_lines_expense ON expense_lines(expense_id,category_id,amount);
CREATE INDEX expense_lines_category ON expense_lines(category_id,expense_id);

CREATE TABLE expense_payments(
  id INTEGER PRIMARY KEY,
  expense_id INTEGER NOT NULL REFERENCES expenses(id),
  amount INTEGER NOT NULL CHECK(amount!=0),
  paid_on TEXT NOT NULL,
  method TEXT NOT NULL CHECK(method IN ('Cash','Bank transfer','JazzCash','Easypaisa')),
  reference TEXT NOT NULL DEFAULT '',
  recorded_by INTEGER NOT NULL REFERENCES users(id),
  recorded_name TEXT NOT NULL,
  request_key TEXT UNIQUE,
  created_at TEXT NOT NULL
);
CREATE INDEX expense_payments_expense ON expense_payments(expense_id);
CREATE INDEX expense_payments_date ON expense_payments(paid_on,method);

-- Photos are encrypted files in data/files. The name here says nothing about the bill.
CREATE TABLE files(id INTEGER PRIMARY KEY,expense_id INTEGER NOT NULL REFERENCES expenses(id),name TEXT NOT NULL UNIQUE,bytes INTEGER NOT NULL,added_by INTEGER NOT NULL REFERENCES users(id),added_name TEXT NOT NULL,added_at TEXT NOT NULL);
CREATE INDEX files_expense ON files(expense_id);

CREATE TABLE budgets(month TEXT NOT NULL,category_id INTEGER NOT NULL REFERENCES expense_categories(id),amount INTEGER NOT NULL CHECK(amount>0),PRIMARY KEY(month,category_id)) WITHOUT ROWID;

CREATE TABLE money_accounts(method TEXT PRIMARY KEY,opening INTEGER,opening_on TEXT,CHECK((opening IS NULL)=(opening_on IS NULL)));
INSERT INTO money_accounts(method) VALUES('Cash'),('Bank transfer'),('JazzCash'),('Easypaisa');
CREATE TABLE transfers(
  id INTEGER PRIMARY KEY,moved_on TEXT NOT NULL,from_method TEXT NOT NULL REFERENCES money_accounts(method),to_method TEXT NOT NULL REFERENCES money_accounts(method),amount INTEGER NOT NULL CHECK(amount>0),
  note TEXT NOT NULL DEFAULT '',recorded_by INTEGER NOT NULL REFERENCES users(id),recorded_name TEXT NOT NULL,request_key TEXT NOT NULL UNIQUE,created_at TEXT NOT NULL,CHECK(from_method!=to_method)
);
CREATE INDEX transfers_date ON transfers(moved_on);
CREATE TABLE cash_counts(
  id INTEGER PRIMARY KEY,counted_on TEXT NOT NULL,expected INTEGER NOT NULL,counted INTEGER NOT NULL CHECK(counted>=0),difference INTEGER NOT NULL,reason TEXT NOT NULL DEFAULT '',
  recorded_by INTEGER NOT NULL REFERENCES users(id),recorded_name TEXT NOT NULL,request_key TEXT NOT NULL UNIQUE,created_at TEXT NOT NULL,CHECK(difference=counted-expected),CHECK(difference=0 OR reason!='')
);

-- Closing a month closes every month before it too.
CREATE TABLE month_closes(month TEXT PRIMARY KEY,closed_by INTEGER NOT NULL REFERENCES users(id),closed_name TEXT NOT NULL,closed_at TEXT NOT NULL,totals TEXT NOT NULL CHECK(json_valid(totals))) WITHOUT ROWID;
-- The month a charge counts in, when that is not the invoice's own month because it was already closed.
ALTER TABLE invoice_lines ADD COLUMN billed_in TEXT;

-- Every rupee that entered or left an account. Fees paid from a deposit move no money, so they are not here.
-- Payments imported from version 1 have no date or method, so they cannot be placed in an account.
CREATE VIEW money_moves AS
  SELECT paid_on day,method,CASE kind WHEN 'refund' THEN 'refunds' ELSE 'fees' END kind,amount,'payment' source,id source_id FROM payments WHERE method IN ('Cash','Bank transfer','JazzCash','Easypaisa')
  UNION ALL SELECT d.entry_date,CASE WHEN d.method!='' THEN d.method ELSE (SELECT o.method FROM deposit_entries o WHERE o.id=d.reverses_id) END,'deposits',d.amount,'deposit',d.id FROM deposit_entries d WHERE d.kind IN ('received','reversal','refund')
  UNION ALL SELECT paid_on,method,'expenses',-amount,'expense',expense_id FROM expense_payments
  UNION ALL SELECT moved_on,from_method,'transfers',-amount,'transfer',id FROM transfers
  UNION ALL SELECT moved_on,to_method,'transfers',amount,'transfer',id FROM transfers
  UNION ALL SELECT counted_on,'Cash','counts',difference,'count',id FROM cash_counts WHERE difference!=0;

CREATE TRIGGER expenses_have_no_gaps BEFORE INSERT ON expenses WHEN NEW.number!=(SELECT coalesce(max(number),0)+1 FROM expenses) BEGIN SELECT RAISE(ABORT,'Expense numbers must have no gaps.'); END;
CREATE TRIGGER expenses_start_pending BEFORE INSERT ON expenses WHEN NEW.status!='Pending' OR NEW.paid!=0 OR NEW.reversed!=0 BEGIN SELECT RAISE(ABORT,'An expense must be approved after it is entered.'); END;
CREATE TRIGGER expenses_no_edit BEFORE UPDATE OF number,spent_on,due_date,vendor_id,description,notes,total,pay_method,pay_on,pay_reference,recurring_id,recurring_month,staff_id,salary_month,reverses_id,entered_by,entered_name,entered_at,request_key ON expenses
  BEGIN SELECT RAISE(ABORT,'An expense cannot be changed. Reverse it instead.'); END;
CREATE TRIGGER expenses_decided_once BEFORE UPDATE OF status ON expenses WHEN OLD.status!='Pending' BEGIN SELECT RAISE(ABORT,'This expense was already decided.'); END;
CREATE TRIGGER expenses_lines_agree BEFORE UPDATE OF status ON expenses WHEN NEW.status='Approved' AND NEW.total!=(SELECT coalesce(sum(amount),0) FROM expense_lines WHERE expense_id=NEW.id) BEGIN SELECT RAISE(ABORT,'The parts of this bill do not add up to its total.'); END;
CREATE TRIGGER expenses_no_delete BEFORE DELETE ON expenses BEGIN SELECT RAISE(ABORT,'Expenses cannot be deleted. Reverse them instead.'); END;
CREATE TRIGGER expense_lines_pending BEFORE INSERT ON expense_lines WHEN (SELECT status FROM expenses WHERE id=NEW.expense_id)!='Pending' BEGIN SELECT RAISE(ABORT,'An expense cannot be changed. Reverse it instead.'); END;
CREATE TRIGGER expense_lines_no_update BEFORE UPDATE ON expense_lines BEGIN SELECT RAISE(ABORT,'An expense cannot be changed. Reverse it instead.'); END;
CREATE TRIGGER expense_lines_no_delete BEFORE DELETE ON expense_lines BEGIN SELECT RAISE(ABORT,'An expense cannot be changed. Reverse it instead.'); END;
CREATE TRIGGER expense_paid AFTER INSERT ON expense_payments BEGIN
  UPDATE expenses SET paid=paid+NEW.amount WHERE id=NEW.expense_id;
  SELECT RAISE(ABORT,'Only an approved expense can be paid.') FROM expenses WHERE id=NEW.expense_id AND (status!='Approved' OR reversed=1);
  SELECT RAISE(ABORT,'This is more than the amount still to be paid.') FROM expenses WHERE id=NEW.expense_id AND ((total>0 AND (paid<0 OR paid>total)) OR (total<0 AND (paid>0 OR paid<total)));
END;
CREATE TRIGGER expense_payments_no_update BEFORE UPDATE ON expense_payments BEGIN SELECT RAISE(ABORT,'Payments cannot be changed.'); END;
CREATE TRIGGER expense_payments_no_delete BEFORE DELETE ON expense_payments BEGIN SELECT RAISE(ABORT,'Payments cannot be deleted.'); END;
CREATE TRIGGER transfers_no_update BEFORE UPDATE ON transfers BEGIN SELECT RAISE(ABORT,'Transfers cannot be changed. Move the money back instead.'); END;
CREATE TRIGGER transfers_no_delete BEFORE DELETE ON transfers BEGIN SELECT RAISE(ABORT,'Transfers cannot be deleted. Move the money back instead.'); END;
CREATE TRIGGER cash_counts_no_update BEFORE UPDATE ON cash_counts BEGIN SELECT RAISE(ABORT,'Cash counts cannot be changed. Count again instead.'); END;
CREATE TRIGGER cash_counts_no_delete BEFORE DELETE ON cash_counts BEGIN SELECT RAISE(ABORT,'Cash counts cannot be deleted. Count again instead.'); END;
CREATE TRIGGER files_no_delete BEFORE DELETE ON files BEGIN SELECT RAISE(ABORT,'Bill photos cannot be deleted.'); END;

-- Nothing dated in a closed month can be added or changed. Corrections go into an open month.
CREATE TRIGGER closed_month_close BEFORE INSERT ON month_closes WHEN NEW.month<=(SELECT max(month) FROM month_closes) BEGIN SELECT RAISE(ABORT,'That month is already closed.'); END;
CREATE TRIGGER closed_no_update BEFORE UPDATE ON month_closes BEGIN SELECT RAISE(ABORT,'A closed month cannot be changed.'); END;
CREATE TRIGGER closed_no_delete BEFORE DELETE ON month_closes BEGIN SELECT RAISE(ABORT,'A closed month cannot be opened again.'); END;
CREATE TRIGGER closed_payments BEFORE INSERT ON payments WHEN substr(NEW.paid_on,1,7)<=(SELECT max(month) FROM month_closes) BEGIN SELECT RAISE(ABORT,'That month is closed. Use a date in an open month.'); END;
CREATE TRIGGER closed_deposits BEFORE INSERT ON deposit_entries WHEN substr(NEW.entry_date,1,7)<=(SELECT max(month) FROM month_closes) BEGIN SELECT RAISE(ABORT,'That month is closed. Use a date in an open month.'); END;
CREATE TRIGGER closed_expenses BEFORE INSERT ON expenses WHEN substr(NEW.spent_on,1,7)<=(SELECT max(month) FROM month_closes) OR substr(NEW.pay_on,1,7)<=(SELECT max(month) FROM month_closes) BEGIN SELECT RAISE(ABORT,'That month is closed. Use a date in an open month.'); END;
CREATE TRIGGER closed_expense_approval BEFORE UPDATE OF status ON expenses WHEN NEW.status='Approved' AND substr(NEW.spent_on,1,7)<=(SELECT max(month) FROM month_closes) BEGIN SELECT RAISE(ABORT,'That month is closed. Reject this expense and enter it in an open month.'); END;
CREATE TRIGGER closed_expense_payments BEFORE INSERT ON expense_payments WHEN substr(NEW.paid_on,1,7)<=(SELECT max(month) FROM month_closes) BEGIN SELECT RAISE(ABORT,'That month is closed. Use a date in an open month.'); END;
CREATE TRIGGER closed_transfers BEFORE INSERT ON transfers WHEN substr(NEW.moved_on,1,7)<=(SELECT max(month) FROM month_closes) BEGIN SELECT RAISE(ABORT,'That month is closed. Use a date in an open month.'); END;
CREATE TRIGGER closed_invoices BEFORE INSERT ON invoices WHEN NEW.month<=(SELECT max(month) FROM month_closes) BEGIN SELECT RAISE(ABORT,'That month is closed, so it cannot have a new invoice.'); END;
CREATE TRIGGER closed_invoice_state BEFORE UPDATE OF state ON invoices WHEN NEW.state!=OLD.state AND OLD.month<=(SELECT max(month) FROM month_closes) BEGIN SELECT RAISE(ABORT,'That month is closed. Give a discount for the full balance instead of cancelling.'); END;
CREATE TRIGGER closed_lines BEFORE INSERT ON invoice_lines WHEN coalesce(NEW.billed_in,(SELECT month FROM invoices WHERE id=NEW.invoice_id))<=(SELECT max(month) FROM month_closes) BEGIN SELECT RAISE(ABORT,'That month is closed. The charge must count in an open month.'); END;
CREATE TRIGGER closed_budget_add BEFORE INSERT ON budgets WHEN NEW.month<=(SELECT max(month) FROM month_closes) BEGIN SELECT RAISE(ABORT,'That month is closed, so its budget cannot change.'); END;
CREATE TRIGGER closed_budget_change BEFORE UPDATE ON budgets WHEN OLD.month<=(SELECT max(month) FROM month_closes) BEGIN SELECT RAISE(ABORT,'That month is closed, so its budget cannot change.'); END;
CREATE TRIGGER closed_budget_remove BEFORE DELETE ON budgets WHEN OLD.month<=(SELECT max(month) FROM month_closes) BEGIN SELECT RAISE(ABORT,'That month is closed, so its budget cannot change.'); END;
CREATE TRIGGER closed_opening BEFORE UPDATE ON money_accounts WHEN OLD.opening_on IS NOT NULL AND EXISTS(SELECT 1 FROM month_closes) BEGIN SELECT RAISE(ABORT,'A month is already closed, so the opening balance cannot change.'); END;
