# Addresses of the server

Written by `npm run docs` from the code. Do not edit by hand.

Every address takes and returns JSON, except photos and downloads. Requests that change something need the page's own origin and the `X-CSRF-Token` from `GET /api/session`. Amounts are whole paisa in answers. Errors look like `{"error": "...", "code": "...", "fields": {}}`.

Lists accept `page`, `pageSize`, `q`, `sort` and `dir`.

## account

| Address | What it does | Who |
|---|---|---|
| `POST /api/account/password` | Change own password | Signed in, before the code too |
| `POST /api/account/authenticator/start` | Begin to set up an authenticator app | Signed in, before the code too |
| `POST /api/account/authenticator/confirm` | Finish it with a code | Signed in, before the code too |
| `POST /api/account/authenticator/remove` | Remove it, where the role allows | Anyone signed in |
| `POST /api/account/recovery-codes` | New recovery codes | Anyone signed in |

## account-moves

| Address | What it does | Who |
|---|---|---|
| `GET /api/account-moves` | Movements of an account | Owner, Manager, Accountant |

## accounts

| Address | What it does | Who |
|---|---|---|
| `GET /api/accounts` | Balances | Owner, Manager, Accountant |
| `POST /api/accounts/opening` | Set the opening balance | Owner |

## approvals

| Address | What it does | Who |
|---|---|---|
| `GET /api/approvals` | Requests that wait for the owner | Owner, Manager, Accountant |
| `POST /api/approvals` | Ask for a reversal, discount or cancellation | Owner, Manager, Accountant |
| `POST /api/approvals/:id/decision` | Approve or refuse | Owner |

## assistant

| Address | What it does | Who |
|---|---|---|
| `GET /api/assistant` | Own chat | Anyone |
| `POST /api/assistant` | Ask a question | Anyone |
| `DELETE /api/assistant` | Delete own chat | Anyone |
| `POST /api/assistant/:id/unhelpful` | Mark an answer in own chat as not helpful | Anyone |
| `GET /api/assistant/reviews` | Questions that went wrong, without names | Owner |
| `POST /api/assistant/reviews/:id` | Keep one as an example, or skip it | Owner |
| `DELETE /api/assistant/examples/:id` | Delete an example | Owner |
| `GET /api/assistant/examples` | Download the kept examples | Owner |

## audit

| Address | What it does | Who |
|---|---|---|
| `GET /api/audit` | Audit log | Owner |

## backups

| Address | What it does | Who |
|---|---|---|
| `GET /api/backups` | Backups | Owner |
| `POST /api/backups` | Back up now | Owner |

## bookings

| Address | What it does | Who |
|---|---|---|
| `GET /api/bookings` | List of bookings | Owner, Manager, Accountant, Warden |
| `GET /api/bookings/:id` | One booking | Owner, Manager, Accountant, Warden |
| `POST /api/bookings` | Book a bed | Owner, Manager |
| `PUT /api/bookings/:id` | Change dates or status | Owner, Manager |
| `POST /api/bookings/:id/move` | Move to another room | Owner, Manager |
| `POST /api/bookings/:id/end` | End the stay | Owner, Manager |

## budgets

| Address | What it does | Who |
|---|---|---|
| `GET /api/budgets` | Budgets and spending of a month | Owner, Manager, Accountant |
| `PUT /api/budgets` | Set a budget | Owner |
| `POST /api/budgets/copy` | Copy last month's budgets | Owner |

## cash-counts

| Address | What it does | Who |
|---|---|---|
| `GET /api/cash-counts` | Cash counts | Owner, Manager, Accountant |
| `POST /api/cash-counts` | Count the cash | Owner, Manager, Accountant |

## complaints

| Address | What it does | Who |
|---|---|---|
| `GET /api/complaints` | List of complaints | Owner, Manager, Warden |
| `GET /api/complaints/:id` | One complaint | Owner, Manager, Warden |
| `POST /api/complaints` | Add a complaint | Owner, Manager, Warden |
| `PUT /api/complaints/:id` | Set priority, person and status | Owner, Manager, Warden |
| `POST /api/complaints/:id/notes` | Add a message or an internal note | Owner, Manager, Warden |
| `POST /api/complaints/:id/photo` | Add a photo | Owner, Manager, Warden |

## dashboard

| Address | What it does | Who |
|---|---|---|
| `GET /api/dashboard` | Numbers for the home page | Owner, Manager, Accountant, Warden |

## deposits

| Address | What it does | Who |
|---|---|---|
| `POST /api/deposits` | Record a deposit | Owner, Manager, Accountant |
| `GET /api/deposits/:id` | One deposit receipt | Owner, Manager, Accountant |

## dues

| Address | What it does | Who |
|---|---|---|
| `GET /api/dues` | Who owes and for how long | Owner, Manager, Accountant, Warden |
| `GET /api/dues/:id/reminders` | Reminder text for WhatsApp | Owner, Manager, Accountant, Warden |

## expense-categories

| Address | What it does | Who |
|---|---|---|
| `POST /api/expense-categories` | Add a category | Owner |
| `PUT /api/expense-categories/:id` | Change a category | Owner |

## expense-options

| Address | What it does | Who |
|---|---|---|
| `GET /api/expense-options` | Categories and vendors for the form | Owner, Manager, Accountant, Warden |

## expenses

| Address | What it does | Who |
|---|---|---|
| `GET /api/expenses` | List of expenses | Owner, Manager, Accountant, Warden |
| `GET /api/expenses/:id` | One expense | Owner, Manager, Accountant, Warden |
| `POST /api/expenses` | Add an expense | Owner, Manager, Accountant, Warden |
| `POST /api/expenses/:id/decision` | Approve or refuse | Owner, Manager |
| `POST /api/expenses/:id/payments` | Pay a bill | Owner, Manager, Accountant |
| `POST /api/expenses/:id/reverse` | Reverse an expense with a linked entry | Owner, Manager, Accountant |
| `POST /api/expenses/:id/photo` | Add a bill photo | Owner, Manager, Accountant, Warden |

## files

| Address | What it does | Who |
|---|---|---|
| `GET /api/files/:id` | Open a bill photo | Owner, Manager, Accountant, Warden |

## inquiries

| Address | What it does | Who |
|---|---|---|
| `POST /api/inquiries` | Send a visit request | Anyone |
| `GET /api/inquiries` | List of inquiries | Owner, Manager, Warden |
| `PUT /api/inquiries/:id` | Set the status | Owner, Manager, Warden |
| `POST /api/inquiries/:id/convert` | Make a resident from an inquiry | Owner, Manager |

## invoice-runs

| Address | What it does | Who |
|---|---|---|
| `GET /api/invoice-runs/preview` | What the monthly invoices would be | Owner, Manager, Accountant |
| `POST /api/invoice-runs` | Create the monthly invoices | Owner, Manager, Accountant |

## invoices

| Address | What it does | Who |
|---|---|---|
| `GET /api/invoices` | List of invoices | Owner, Manager, Accountant |
| `GET /api/invoices/:id` | One invoice | Owner, Manager, Accountant |
| `POST /api/invoices/:id/issue` | Issue a draft | Owner, Manager, Accountant |
| `POST /api/invoices/:id/charges` | Add a charge | Owner, Manager, Accountant |
| `PUT /api/invoices/:id/due-date` | Set the due date | Owner, Manager, Accountant |
| `POST /api/invoices/:id/discard` | Delete a draft | Owner, Manager, Accountant |

## late-fees

| Address | What it does | Who |
|---|---|---|
| `GET /api/late-fees` | Overdue invoices that can get a late fee | Owner, Manager, Accountant |
| `POST /api/late-fees` | Add late fees, once for each invoice | Owner, Manager, Accountant |

## leaves

| Address | What it does | Who |
|---|---|---|
| `GET /api/leaves` | Residents on leave | Owner, Manager, Warden |
| `POST /api/leaves` | Record a leave | Owner, Manager, Warden |
| `POST /api/leaves/:id/cancel` | Cancel a leave | Owner, Manager, Warden |

## login

| Address | What it does | Who |
|---|---|---|
| `POST /api/login` | Username and password | Anyone |
| `POST /api/login/code` | Authenticator or recovery code | Signed in, before the code too |

## logout

| Address | What it does | Who |
|---|---|---|
| `POST /api/logout` | Sign out | Signed in, before the code too |

## me

| Address | What it does | Who |
|---|---|---|
| `GET /api/me/account` | Own balance | Resident |
| `GET /api/me/invoices` | Own invoices | Resident |
| `GET /api/me/invoices/:id` | One own invoice | Resident |
| `GET /api/me/payments` | Own payments | Resident |
| `GET /api/me/payments/:id` | One own receipt | Resident |
| `GET /api/me` | Resident's home page | Resident |
| `PUT /api/me/profile` | Change own contact details | Resident |
| `GET /api/me/payment-proofs` | Own payment proofs | Resident |
| `POST /api/me/payment-proofs` | Send a payment proof | Resident |
| `POST /api/me/payment-proofs/:id/photo` | Add its photo | Resident |
| `GET /api/me/complaints` | Own complaints | Resident |
| `POST /api/me/complaints` | Report a problem | Resident |
| `POST /api/me/complaints/:id/notes` | Add a message | Resident |
| `POST /api/me/complaints/:id/photo` | Add a photo | Resident |
| `GET /api/me/menu` | Menu and own meals | Resident |
| `PUT /api/me/meals` | Switch own meal on or off | Resident |
| `GET /api/me/notices` | Notices for residents | Resident |
| `POST /api/me/notices/:id/read` | Mark as read | Resident |

## meal-counts

| Address | What it does | Who |
|---|---|---|
| `GET /api/meal-counts` | How many will eat | Owner, Manager, Warden |

## meal-optouts

| Address | What it does | Who |
|---|---|---|
| `PUT /api/meal-optouts` | Switch a meal on or off for a resident | Owner, Manager, Warden |

## menu

| Address | What it does | Who |
|---|---|---|
| `GET /api/menu` | Weekly menu | Owner, Manager, Warden |
| `PUT /api/menu` | Save one day | Owner, Manager, Warden |

## month-closes

| Address | What it does | Who |
|---|---|---|
| `GET /api/month-closes` | Closed months | Owner, Manager, Accountant |
| `POST /api/month-closes` | Close a month | Owner |

## notices

| Address | What it does | Who |
|---|---|---|
| `GET /api/notices` | Notices | Owner, Manager, Warden |
| `POST /api/notices` | Write a notice | Owner, Manager, Warden |
| `POST /api/notices/:id/withdraw` | Withdraw a notice | Owner, Manager, Warden |

## occupancy

| Address | What it does | Who |
|---|---|---|
| `GET /api/occupancy` | Bed map for a night | Owner, Manager, Accountant, Warden |

## payment-proofs

| Address | What it does | Who |
|---|---|---|
| `GET /api/payment-proofs` | Proofs sent by residents | Owner, Manager, Accountant |
| `POST /api/payment-proofs/:id/decision` | Accept or refuse a proof | Owner, Manager, Accountant |

## payments

| Address | What it does | Who |
|---|---|---|
| `GET /api/payments` | List of payments | Owner, Manager, Accountant |
| `GET /api/payments/:id` | One receipt | Owner, Manager, Accountant |
| `POST /api/payments` | Record a payment | Owner, Manager, Accountant |

## payslips

| Address | What it does | Who |
|---|---|---|
| `GET /api/payslips/:id` | One payslip | Owner, Accountant |

## photos

| Address | What it does | Who |
|---|---|---|
| `GET /api/photos/:id/:file` | A website photo in one size | Anyone |

## places

| Address | What it does | Who |
|---|---|---|
| `GET /api/places` | Free beds between two days | Owner, Manager, Accountant, Warden |

## plan-items

| Address | What it does | Who |
|---|---|---|
| `POST /api/plan-items/:id/prices` | New price from a date | Owner, Manager, Accountant |
| `POST /api/plan-items/:id/end` | End an item | Owner, Manager, Accountant |
| `PUT /api/plan-items/:id/readings` | Save a meter reading | Owner, Manager, Accountant |

## print-settings

| Address | What it does | Who |
|---|---|---|
| `GET /api/print-settings` | Paper width and hostel details for printing | Anyone signed in |

## recurring-bills

| Address | What it does | Who |
|---|---|---|
| `GET /api/recurring-bills` | Monthly bills | Owner, Manager, Accountant |
| `POST /api/recurring-bills` | Add a monthly bill | Owner, Manager, Accountant |
| `PUT /api/recurring-bills/:id` | Change a monthly bill | Owner, Manager, Accountant |

## register

| Address | What it does | Who |
|---|---|---|
| `GET /api/register` | Night attendance | Owner, Manager, Warden |
| `PUT /api/register` | Save it | Owner, Manager, Warden |

## reports

| Address | What it does | Who |
|---|---|---|
| `GET /api/reports/income` | Billed income and expenses | Owner, Manager, Accountant |
| `GET /api/reports/cash-flow` | Money received and paid | Owner, Manager, Accountant |
| `GET /api/reports/budget` | Budget against spending | Owner, Manager, Accountant |
| `GET /api/reports/collections` | Collection by month | Owner, Manager, Accountant |
| `GET /api/reports/occupancy` | How full the hostel was | Owner, Manager, Accountant |
| `GET /api/reports/vendors` | Spending by vendor | Owner, Manager, Accountant |
| `GET /api/reports/salaries` | Salaries paid and due | Owner, Accountant |
| `GET /api/reports/statement` | One resident's statement | Owner, Manager, Accountant |

## search

| Address | What it does | Who |
|---|---|---|
| `GET /api/search` | Quick search by name, phone, room or number | Owner, Manager, Accountant, Warden |

## session

| Address | What it does | Who |
|---|---|---|
| `GET /api/session` | Who is signed in, and the token that forms must send | Anyone |

## settings

| Address | What it does | Who |
|---|---|---|
| `GET /api/settings` | All settings | Owner |
| `PUT /api/settings` | Change settings | Owner |

## settlements

| Address | What it does | Who |
|---|---|---|
| `GET /api/settlements/:id` | One settlement | Owner, Manager, Accountant |

## site

| Address | What it does | Who |
|---|---|---|
| `GET /api/site` | Published website content and public settings | Anyone |

## staff

| Address | What it does | Who |
|---|---|---|
| `GET /api/staff` | Staff and salaries | Owner, Accountant |
| `POST /api/staff` | Add a staff member | Owner |
| `PUT /api/staff/:id` | Change a staff member | Owner |
| `POST /api/staff/:id/salary` | Set a salary from a month | Owner |
| `POST /api/staff/:id/pay` | Pay a salary | Owner, Accountant |
| `POST /api/staff/:id/advances` | Give an advance | Owner, Accountant |

## staff-names

| Address | What it does | Who |
|---|---|---|
| `GET /api/staff-names` | Names and jobs only | Owner, Manager, Accountant, Warden |

## staff-register

| Address | What it does | Who |
|---|---|---|
| `GET /api/staff-register` | Staff attendance | Owner, Manager, Warden |
| `PUT /api/staff-register` | Save it | Owner, Manager, Warden |

## stock

| Address | What it does | Who |
|---|---|---|
| `GET /api/stock` | Kitchen stock | Owner, Manager, Warden |
| `POST /api/stock` | Add an item | Owner, Manager, Warden |
| `PUT /api/stock/:id` | Change an item | Owner, Manager, Warden |
| `GET /api/stock/:id/moves` | History of an item | Owner, Manager, Warden |
| `POST /api/stock/:id/moves` | Stock in, out or counted | Owner, Manager, Warden |

## students

| Address | What it does | Who |
|---|---|---|
| `GET /api/students` | List of residents | Owner, Manager, Accountant, Warden |
| `GET /api/students/:id` | One resident | Owner, Manager, Accountant, Warden |
| `POST /api/students` | Add a resident | Owner, Manager |
| `PUT /api/students/:id` | Change name and contact | Owner, Manager |
| `DELETE /api/students/:id` | Delete a resident without history | Owner, Manager |
| `POST /api/students/:id/plan` | Add an item to the fee plan | Owner, Manager, Accountant |
| `GET /api/students/:id/account` | Balance, credit and deposit of a resident | Owner, Manager, Accountant |
| `GET /api/students/:id/settlement` | Work out the check-out | Owner, Manager, Accountant |
| `POST /api/students/:id/settlement` | Prepare it. Only an owner can make it final | Owner, Manager, Accountant |
| `PUT /api/students/:id/profile` | Guardian, emergency contact and other details | Owner, Manager |
| `PUT /api/students/:id/cnic` | Save the CNIC, encrypted | Owner, Manager |
| `POST /api/students/:id/cnic-view` | Show the full CNIC. Written to the audit log | Owner, Manager |
| `POST /api/students/:id/documents` | Add a document photo | Owner, Manager |

## transfers

| Address | What it does | Who |
|---|---|---|
| `POST /api/transfers` | Move money between own accounts | Owner, Manager, Accountant |

## units

| Address | What it does | Who |
|---|---|---|
| `GET /api/units` | List of rooms and flats | Owner, Manager, Accountant, Warden |
| `GET /api/units/:id` | One room | Owner, Manager, Accountant, Warden |
| `POST /api/units` | Add a room | Owner, Manager |
| `PUT /api/units/:id` | Change a room | Owner, Manager |
| `DELETE /api/units/:id` | Delete a room without history | Owner, Manager |

## uploads

| Address | What it does | Who |
|---|---|---|
| `GET /api/uploads/:id` | Open a document or photo, if the role or owner allows | Anyone signed in |
| `DELETE /api/uploads/:id` | Delete a document | Owner, Manager |

## users

| Address | What it does | Who |
|---|---|---|
| `GET /api/users` | Accounts | Owner |
| `POST /api/users` | Add an account | Owner |
| `PUT /api/users/:id` | Change role or switch off | Owner |
| `POST /api/users/:id/password` | Set a temporary password | Owner |
| `POST /api/users/:id/authenticator-reset` | Remove a lost authenticator | Owner |

## visitors

| Address | What it does | Who |
|---|---|---|
| `GET /api/visitors` | Visitor book | Owner, Manager, Warden |
| `POST /api/visitors` | Visitor comes in | Owner, Manager, Warden |
| `POST /api/visitors/:id/leave` | Visitor goes out | Owner, Manager, Warden |

## website

| Address | What it does | Who |
|---|---|---|
| `GET /api/website` | Everything on the website, with drafts | Owner |
| `POST /api/website/types` | Add a room type | Owner |
| `PUT /api/website/types/:id` | Change it | Owner |
| `DELETE /api/website/types/:id` | Delete it | Owner |
| `POST /api/website/items` | Add a rule, question or facility | Owner |
| `PUT /api/website/items/:id` | Change it | Owner |
| `DELETE /api/website/items/:id` | Delete it | Owner |
| `POST /api/website/photos` | Add a photo | Owner |
| `PUT /api/website/photos/:id` | Change its caption or place | Owner |
| `DELETE /api/website/photos/:id` | Delete it | Owner |
