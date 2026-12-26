# Who may do what

Written by `npm run docs` from the code. Do not edit by hand.

The server checks every request against this table. A test tries every restricted address (169 of 187) with every role and with nobody signed in.

| What | Owner | Manager | Accountant | Warden | Resident |
|---|---|---|---|---|---|
| Add staff, reset passwords, create portal accounts | Yes | No | No | No | No |
| Settings, the website and the assistant | Yes | No | No | No | No |
| Read the audit log | Yes | No | No | No | No |
| Make and see backups | Yes | No | No | No | No |
| Open the dashboard home page | Yes | Yes | Yes | Yes | No |
| See rooms and the bed map | Yes | Yes | Yes | Yes | No |
| Add and change rooms | Yes | Yes | No | No | No |
| See residents | Yes | Yes | Yes | Yes | No |
| Add and change residents | Yes | Yes | No | No | No |
| See bookings | Yes | Yes | Yes | Yes | No |
| Book, move and end a stay | Yes | Yes | No | No | No |
| See who owes money | Yes | Yes | Yes | Yes | No |
| See invoices, payments and deposits | Yes | Yes | Yes | No | No |
| Create invoices, record payments and deposits, check payment proofs | Yes | Yes | Yes | No | No |
| Ask for a reversal, discount, cancellation or check-out settlement | Yes | Yes | Yes | No | No |
| Approve or refuse those requests | Yes | No | No | No | No |
| Enter an expense request. A warden sees only their own | Yes | Yes | Yes | Yes | No |
| See all expenses | Yes | Yes | Yes | No | No |
| Record and pay expenses, monthly bills | Yes | Yes | Yes | No | No |
| Approve expenses. A manager only up to the owner's limit, never their own | Yes | Yes | No | No | No |
| See staff salaries | Yes | No | Yes | No | No |
| Pay salaries and small advances | Yes | No | Yes | No | No |
| Add staff members and set salaries | Yes | No | No | No | No |
| See budgets and money reports | Yes | Yes | Yes | No | No |
| Set budgets | Yes | No | No | No | No |
| See cash, bank and wallet balances | Yes | Yes | Yes | No | No |
| Move money between accounts and count cash | Yes | Yes | Yes | No | No |
| Close a month | Yes | No | No | No | No |
| See staff names, jobs and duties | Yes | Yes | Yes | Yes | No |
| Open identity documents and full CNIC numbers | Yes | Yes | No | No | No |
| Handle complaints | Yes | Yes | No | Yes | No |
| Attendance, leave and visitors | Yes | Yes | No | Yes | No |
| Menu, meal numbers and kitchen stock | Yes | Yes | No | Yes | No |
| Write notices | Yes | Yes | No | Yes | No |
| See their own room, fees, receipts, complaints, meals and notices | No | No | No | No | Yes |
| Send their own complaints, payment proofs, meal choices and details | No | No | No | No | Yes |
| See inquiries | Yes | Yes | No | Yes | No |
| Set the status of an inquiry | Yes | Yes | No | Yes | No |

A resident reaches only their own records: the resident always comes from the sign-in, never from the address. Owner: 36 of 38, Manager: 26 of 38, Accountant: 17 of 38, Warden: 13 of 38, Resident: 2 of 38.
