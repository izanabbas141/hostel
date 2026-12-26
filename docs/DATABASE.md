# Database

Written by `npm run docs` from the code. Do not edit by hand.

One SQLite file, `data/hostel.sqlite`. Money is stored as whole paisa. Days are `YYYY-MM-DD` and months are `YYYY-MM`. Payments, invoice lines, expenses and account movements cannot be edited or deleted: rules inside the database refuse it.

The diagrams show in GitHub, and in VS Code with a Mermaid preview extension. A line means "one record on the left has many on the right".

## Sign-in and accounts

```mermaid
erDiagram
  users {
    INTEGER id PK
    TEXT username
    TEXT display_name
    TEXT role
    INTEGER student_id FK
    TEXT password
    INTEGER must_change_password
    INTEGER active
    TEXT totp_secret
    TEXT totp_pending
    INTEGER totp_last_step
    TEXT created_at
  }
  sessions {
    INTEGER id PK
    TEXT token_hash
    INTEGER user_id FK
    TEXT stage
    TEXT csrf
    INTEGER created_at
    INTEGER last_seen_at
    INTEGER expires_at
  }
  recovery_codes {
    INTEGER user_id PK
    TEXT code_hash PK
    TEXT used_at
  }
  rate_limits {
    TEXT key PK
    INTEGER hits
    INTEGER until
  }
  audit_log {
    INTEGER id PK
    TEXT at
    INTEGER user_id FK
    TEXT username
    TEXT role
    TEXT action
    TEXT entity
    TEXT entity_id
    TEXT before
    TEXT after
    TEXT ip
  }
  settings {
    TEXT key PK
    TEXT value
    TEXT updated_at
    INTEGER updated_by FK
  }
  backup_runs {
    INTEGER id PK
    TEXT at
    TEXT day
    TEXT reason
    TEXT file
    INTEGER bytes
    INTEGER ok
    TEXT offsite
    TEXT error
  }
  schema_migrations {
    INTEGER id PK
    TEXT name
    TEXT checksum
    TEXT applied_at
  }
  students ||--o{ users : "student_id"
  users ||--o{ sessions : "user_id"
  users ||--o{ recovery_codes : "user_id"
  users ||--o{ audit_log : "user_id"
  users ||--o{ settings : "updated_by"
```

## Residents, rooms and bookings

```mermaid
erDiagram
  students {
    INTEGER id PK
    TEXT name
    TEXT phone
    TEXT email
    TEXT notes
  }
  resident_profiles {
    INTEGER student_id PK
    TEXT cnic_sealed
    TEXT cnic_last4
    TEXT guardian_name
    TEXT guardian_relation
    TEXT guardian_phone
    TEXT emergency_name
    TEXT emergency_phone
    TEXT institution
    TEXT home_address
    TEXT agreement_start
    TEXT agreement_end
  }
  units {
    INTEGER id PK
    TEXT name
    TEXT type
    INTEGER capacity
    INTEGER rent
    INTEGER maintenance
    TEXT building
    TEXT floor
    INTEGER type_id FK
  }
  beds {
    INTEGER id PK
    INTEGER unit_id FK
    INTEGER number
    INTEGER active
  }
  bookings {
    INTEGER id PK
    INTEGER student_id FK
    INTEGER unit_id FK
    TEXT start
    TEXT end
    TEXT status
    INTEGER bed_id FK
    INTEGER moved_from FK
  }
  inquiries {
    INTEGER id PK
    TEXT details
    TEXT status
    TEXT created
    TEXT visit_on
    TEXT note
    INTEGER student_id FK
  }
  uploads {
    INTEGER id PK
    TEXT area
    INTEGER student_id FK
    INTEGER complaint_id FK
    INTEGER proof_id FK
    TEXT label
    TEXT name
    INTEGER bytes
    INTEGER added_by FK
    TEXT added_name
    TEXT added_at
  }
  students ||--o{ resident_profiles : "student_id"
  site_types ||--o{ units : "type_id"
  units ||--o{ beds : "unit_id"
  bookings ||--o{ bookings : "moved_from"
  beds ||--o{ bookings : "bed_id"
  units ||--o{ bookings : "unit_id"
  students ||--o{ bookings : "student_id"
  students ||--o{ inquiries : "student_id"
  users ||--o{ uploads : "added_by"
  payment_proofs ||--o{ uploads : "proof_id"
  complaints ||--o{ uploads : "complaint_id"
  students ||--o{ uploads : "student_id"
```

## Fees

```mermaid
erDiagram
  plan_items {
    INTEGER id PK
    INTEGER student_id FK
    TEXT kind
    TEXT label
    TEXT billing
    INTEGER prorate
    TEXT ended_on
    TEXT created_at
  }
  plan_prices {
    INTEGER id PK
    INTEGER item_id FK
    INTEGER amount
    TEXT starts_on
  }
  meter_readings {
    INTEGER id PK
    INTEGER item_id FK
    TEXT month
    INTEGER previous
    INTEGER current
  }
  invoices {
    INTEGER id PK
    INTEGER number
    INTEGER student_id FK
    TEXT month
    INTEGER days
    TEXT issued_on
    TEXT due_date
    TEXT state
    INTEGER total
    INTEGER paid
    INTEGER imported
    TEXT created_at
  }
  invoice_lines {
    INTEGER id PK
    INTEGER invoice_id FK
    TEXT kind
    TEXT label
    TEXT detail
    INTEGER amount
    TEXT created_at
    TEXT billed_in
  }
  payments {
    INTEGER id PK
    INTEGER receipt_no
    INTEGER student_id FK
    TEXT kind
    INTEGER amount
    TEXT paid_on
    TEXT method
    TEXT reference
    INTEGER received_by FK
    TEXT received_name
    INTEGER reverses_id FK
    TEXT reason
    TEXT request_key
    TEXT created_at
  }
  allocations {
    INTEGER id PK
    INTEGER payment_id FK
    INTEGER invoice_id FK
    INTEGER amount
    TEXT created_at
  }
  deposit_entries {
    INTEGER id PK
    INTEGER number
    INTEGER student_id FK
    TEXT kind
    INTEGER amount
    TEXT entry_date
    TEXT method
    TEXT reference
    TEXT reason
    INTEGER recorded_by FK
    TEXT recorded_name
    INTEGER reverses_id FK
    INTEGER settlement_id FK
    TEXT request_key
    TEXT created_at
  }
  settlements {
    INTEGER id PK
    INTEGER student_id FK
    TEXT settled_on
    INTEGER deposit
    INTEGER credit
    INTEGER dues
    INTEGER deductions
    INTEGER refund
    INTEGER still_due
    TEXT method
    TEXT reference
    INTEGER recorded_by FK
    TEXT recorded_name
    TEXT request_key
    TEXT created_at
    INTEGER checkout_id FK
  }
  checkouts {
    INTEGER id PK
    INTEGER student_id FK
    TEXT settled_on
    INTEGER deposit
    INTEGER credit
    INTEGER dues
    INTEGER deductions
    INTEGER refund
    INTEGER still_due
    TEXT items
    TEXT method
    TEXT reference
    INTEGER prepared_by FK
    TEXT prepared_name
    TEXT request_key
    TEXT created_at
  }
  approvals {
    INTEGER id PK
    TEXT type
    INTEGER subject_id
    INTEGER student_id FK
    INTEGER amount
    TEXT reason
    TEXT status
    INTEGER requested_by FK
    TEXT requested_at
    INTEGER decided_by FK
    TEXT decided_at
    TEXT note
  }
  payment_proofs {
    INTEGER id PK
    INTEGER student_id FK
    INTEGER amount
    TEXT paid_on
    TEXT method
    TEXT reference
    TEXT status
    INTEGER payment_id FK
    TEXT note
    INTEGER decided_by FK
    TEXT decided_name
    TEXT decided_at
    TEXT request_key
    TEXT created_at
  }
  fees_v1 {
    INTEGER id PK
    INTEGER student_id FK
    TEXT month
    INTEGER amount
    INTEGER paid
    TEXT reference
  }
  students ||--o{ plan_items : "student_id"
  plan_items ||--o{ plan_prices : "item_id"
  plan_items ||--o{ meter_readings : "item_id"
  students ||--o{ invoices : "student_id"
  invoices ||--o{ invoice_lines : "invoice_id"
  payments ||--o{ payments : "reverses_id"
  users ||--o{ payments : "received_by"
  students ||--o{ payments : "student_id"
  invoices ||--o{ allocations : "invoice_id"
  payments ||--o{ allocations : "payment_id"
  settlements ||--o{ deposit_entries : "settlement_id"
  deposit_entries ||--o{ deposit_entries : "reverses_id"
  users ||--o{ deposit_entries : "recorded_by"
  students ||--o{ deposit_entries : "student_id"
  checkouts ||--o{ settlements : "checkout_id"
  users ||--o{ settlements : "recorded_by"
  students ||--o{ settlements : "student_id"
  users ||--o{ checkouts : "prepared_by"
  students ||--o{ checkouts : "student_id"
  users ||--o{ approvals : "decided_by"
  users ||--o{ approvals : "requested_by"
  students ||--o{ approvals : "student_id"
  users ||--o{ payment_proofs : "decided_by"
  payments ||--o{ payment_proofs : "payment_id"
  students ||--o{ payment_proofs : "student_id"
  students ||--o{ fees_v1 : "student_id"
```

## Money out and accounts

```mermaid
erDiagram
  expenses {
    INTEGER id PK
    INTEGER number
    TEXT spent_on
    TEXT due_date
    INTEGER vendor_id FK
    TEXT description
    TEXT notes
    INTEGER total
    INTEGER paid
    TEXT status
    TEXT pay_method
    TEXT pay_on
    TEXT pay_reference
    INTEGER recurring_id FK
    TEXT recurring_month
    INTEGER staff_id FK
    TEXT salary_month
    INTEGER reverses_id FK
    INTEGER reversed
    INTEGER entered_by FK
    TEXT entered_name
    TEXT entered_at
    INTEGER decided_by FK
    TEXT decided_name
    TEXT decided_at
    TEXT decision_note
    TEXT request_key
  }
  expense_lines {
    INTEGER id PK
    INTEGER expense_id FK
    INTEGER category_id FK
    INTEGER amount
    TEXT note
  }
  expense_payments {
    INTEGER id PK
    INTEGER expense_id FK
    INTEGER amount
    TEXT paid_on
    TEXT method
    TEXT reference
    INTEGER recorded_by FK
    TEXT recorded_name
    TEXT request_key
    TEXT created_at
  }
  expense_categories {
    INTEGER id PK
    TEXT name
    TEXT key
    INTEGER active
  }
  vendors {
    INTEGER id PK
    TEXT name
    TEXT phone
    TEXT notes
  }
  files {
    INTEGER id PK
    INTEGER expense_id FK
    TEXT name
    INTEGER bytes
    INTEGER added_by FK
    TEXT added_name
    TEXT added_at
  }
  recurring_bills {
    INTEGER id PK
    TEXT label
    INTEGER category_id FK
    INTEGER vendor_id FK
    INTEGER amount
    INTEGER due_day
    TEXT first_month
    TEXT last_month
  }
  budgets {
    TEXT month PK
    INTEGER category_id PK
    INTEGER amount
  }
  staff {
    INTEGER id PK
    TEXT name
    TEXT job
    TEXT phone
    TEXT joined_on
    TEXT left_on
    TEXT duty
    TEXT emergency
    TEXT address
    TEXT notes
  }
  staff_salaries {
    INTEGER id PK
    INTEGER staff_id FK
    INTEGER amount
    TEXT starts_on
  }
  staff_advances {
    INTEGER id PK
    INTEGER staff_id FK
    INTEGER amount
    TEXT day
    TEXT method
    INTEGER expense_id FK
    TEXT note
    INTEGER recorded_by FK
    TEXT recorded_name
    TEXT request_key
    TEXT created_at
  }
  money_accounts {
    TEXT method PK
    INTEGER opening
    TEXT opening_on
  }
  transfers {
    INTEGER id PK
    TEXT moved_on
    TEXT from_method FK
    TEXT to_method FK
    INTEGER amount
    TEXT note
    INTEGER recorded_by FK
    TEXT recorded_name
    TEXT request_key
    TEXT created_at
  }
  cash_counts {
    INTEGER id PK
    TEXT counted_on
    INTEGER expected
    INTEGER counted
    INTEGER difference
    TEXT reason
    INTEGER recorded_by FK
    TEXT recorded_name
    TEXT request_key
    TEXT created_at
  }
  month_closes {
    TEXT month PK
    INTEGER closed_by FK
    TEXT closed_name
    TEXT closed_at
    TEXT totals
  }
  users ||--o{ expenses : "decided_by"
  users ||--o{ expenses : "entered_by"
  expenses ||--o{ expenses : "reverses_id"
  staff ||--o{ expenses : "staff_id"
  recurring_bills ||--o{ expenses : "recurring_id"
  vendors ||--o{ expenses : "vendor_id"
  expense_categories ||--o{ expense_lines : "category_id"
  expenses ||--o{ expense_lines : "expense_id"
  users ||--o{ expense_payments : "recorded_by"
  expenses ||--o{ expense_payments : "expense_id"
  users ||--o{ files : "added_by"
  expenses ||--o{ files : "expense_id"
  vendors ||--o{ recurring_bills : "vendor_id"
  expense_categories ||--o{ recurring_bills : "category_id"
  expense_categories ||--o{ budgets : "category_id"
  staff ||--o{ staff_salaries : "staff_id"
  users ||--o{ staff_advances : "recorded_by"
  expenses ||--o{ staff_advances : "expense_id"
  staff ||--o{ staff_advances : "staff_id"
  users ||--o{ transfers : "recorded_by"
  money_accounts ||--o{ transfers : "to_method"
  money_accounts ||--o{ transfers : "from_method"
  users ||--o{ cash_counts : "recorded_by"
  users ||--o{ month_closes : "closed_by"
```

## Daily work

```mermaid
erDiagram
  complaints {
    INTEGER id PK
    INTEGER number
    INTEGER student_id FK
    INTEGER unit_id FK
    TEXT category
    TEXT details
    TEXT priority
    TEXT status
    INTEGER assigned_to FK
    INTEGER created_by FK
    TEXT created_name
    TEXT created_at
    TEXT resolved_at
    TEXT request_key
  }
  complaint_notes {
    INTEGER id PK
    INTEGER complaint_id FK
    TEXT text
    INTEGER staff_only
    INTEGER by_id FK
    TEXT by_name
    TEXT at
  }
  complaint_costs {
    INTEGER expense_id PK
    INTEGER complaint_id FK
  }
  attendance {
    INTEGER student_id PK
    TEXT day PK
    TEXT roll PK
    TEXT status
    TEXT by_name
    TEXT at
  }
  staff_attendance {
    INTEGER staff_id PK
    TEXT day PK
    TEXT status
    TEXT by_name
    TEXT at
  }
  leaves {
    INTEGER id PK
    INTEGER student_id FK
    TEXT starts
    TEXT ends
    TEXT reason
    TEXT by_name
    TEXT created_at
    TEXT cancelled_at
  }
  visitors {
    INTEGER id PK
    TEXT name
    TEXT phone
    INTEGER student_id FK
    TEXT purpose
    TEXT arrived_at
    TEXT left_at
    TEXT by_name
  }
  menu {
    INTEGER day PK
    TEXT meal PK
    TEXT items
  }
  meal_optouts {
    TEXT day PK
    TEXT meal PK
    INTEGER student_id PK
    TEXT by_name
    TEXT at
  }
  stock_items {
    INTEGER id PK
    TEXT name
    TEXT unit
    INTEGER low_at
    INTEGER active
  }
  stock_moves {
    INTEGER id PK
    INTEGER item_id FK
    TEXT kind
    INTEGER quantity
    TEXT note
    TEXT by_name
    TEXT at
    TEXT request_key
  }
  notices {
    INTEGER id PK
    TEXT title
    TEXT body
    TEXT audience
    TEXT building
    TEXT floor
    INTEGER student_id FK
    TEXT ends_on
    TEXT by_name
    TEXT created_at
    TEXT withdrawn_at
  }
  notice_reads {
    INTEGER notice_id PK
    INTEGER student_id PK
    TEXT at
  }
  users ||--o{ complaints : "created_by"
  staff ||--o{ complaints : "assigned_to"
  units ||--o{ complaints : "unit_id"
  students ||--o{ complaints : "student_id"
  users ||--o{ complaint_notes : "by_id"
  complaints ||--o{ complaint_notes : "complaint_id"
  complaints ||--o{ complaint_costs : "complaint_id"
  expenses ||--o{ complaint_costs : "expense_id"
  students ||--o{ attendance : "student_id"
  staff ||--o{ staff_attendance : "staff_id"
  students ||--o{ leaves : "student_id"
  students ||--o{ visitors : "student_id"
  students ||--o{ meal_optouts : "student_id"
  stock_items ||--o{ stock_moves : "item_id"
  students ||--o{ notices : "student_id"
  students ||--o{ notice_reads : "student_id"
  notices ||--o{ notice_reads : "notice_id"
```

## Website and assistant

```mermaid
erDiagram
  site_types {
    INTEGER id PK
    TEXT kind
    TEXT name
    TEXT description
    TEXT features
    INTEGER price
    INTEGER show_price
    INTEGER published
    INTEGER sort
  }
  site_items {
    INTEGER id PK
    TEXT kind
    TEXT title
    TEXT body
    INTEGER published
    INTEGER sort
  }
  site_photos {
    INTEGER id PK
    INTEGER type_id FK
    TEXT caption
    INTEGER width
    INTEGER height
    INTEGER hero
    INTEGER sort
    TEXT added_at
  }
  site_photo_files {
    INTEGER photo_id PK
    INTEGER width PK
    TEXT format PK
    TEXT name
  }
  chats {
    INTEGER id PK
    INTEGER user_id FK
    TEXT visitor
    TEXT last_at
  }
  chat_messages {
    INTEGER id PK
    INTEGER chat_id FK
    TEXT question
    TEXT reply
    TEXT intent
    REAL confidence
    TEXT lang
    INTEGER unhelpful
    INTEGER reviewed
    TEXT at
  }
  assistant_examples {
    INTEGER id PK
    TEXT text
    TEXT intent
    TEXT lang
    TEXT added_at
  }
  site_types ||--o{ site_photos : "type_id"
  site_photos ||--o{ site_photo_files : "photo_id"
  users ||--o{ chats : "user_id"
  chats ||--o{ chat_messages : "chat_id"
```
