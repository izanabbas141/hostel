# VIP Cheema Brand Boys Hostels and Flats

Public website and private hostel dashboard. Records are kept in one SQLite file on your computer or server. No separate database is needed.

**Status:** all six stages are built. [docs/COMPLETION.md](docs/COMPLETION.md) says, for each feature, what was tested and what still needs a real account, device or person.

| Document | For |
|---|---|
| [docs/owner-guide.pdf](docs/owner-guide.pdf) | The owner: two pages, English and Urdu |
| [docs/PERMISSIONS.md](docs/PERMISSIONS.md) | Who may do what |
| [docs/API.md](docs/API.md), [docs/DATABASE.md](docs/DATABASE.md) | Developers |
| [assistant/MODEL_CARD.md](assistant/MODEL_CARD.md) | How the assistant was trained, and its real scores |

## Start on Windows

You need Node.js 22.13 or later (24 recommended). Open this folder in VS Code, open its terminal, then run:

```powershell
npm install
npm run setup
npm run dev
```

`npm run setup` asks for the owner's username and password. There are no default passwords. Open http://localhost:5173 for the website, http://localhost:5173/admin for the dashboard and http://localhost:5173/portal for residents. Press Ctrl+C to stop.

At the first sign-in, the owner scans a QR code with an authenticator app, such as Google Authenticator, and saves ten recovery codes.

### Keep your encryption key safe

Setup creates a file named `.env` with a line that starts with `APP_KEY=`. **Copy that line somewhere away from this computer.** Backups cannot be opened without it, and nobody can recover it for you.

## Upgrade from version 1

1. Stop the server with Ctrl+C.
2. Copy the whole `data` folder somewhere safe. Copying only `hostel.sqlite` is not enough, because recent records can still be in `hostel.sqlite-wal`.
3. Run `npm install`, then `npm run setup`.

Setup makes a checked backup, upgrades the database, and compares record counts and fee totals before and after. If anything differs, that step is undone. Your username and password stay the same, and the account becomes the owner. The server will not start on a database that still needs upgrading.

## Who can do what

The server checks every request. Hiding a button is only a convenience.

| Area | Owner | Manager | Accountant | Warden | Resident |
|---|---|---|---|---|---|
| Website, users, settings, audit log, backups | Full | No | No | No | No |
| Rooms, beds, residents, bookings | Full | Full | View | View | Own, view |
| Documents and full CNIC | Full | Full | No | No | No |
| Fee plans, invoices, payments, deposits | Full | Full | Full | No | Own, view |
| Payment proofs from residents | Approve | Approve | Approve | No | Send own |
| Dues and reminders | Full | Full | Full | View | Own, view |
| Reverse a payment or deposit, give a discount, cancel an invoice | Approve | Ask | Ask | No | No |
| Check-out: deductions and refund | Approve | Prepare | Prepare | No | No |
| Expenses | Approve | Add, approve up to a limit | Add | Ask, see own | No |
| Budgets and money reports | Full | View | View | No | No |
| Cash and accounts | Full, sets opening balances | Move and count | Move and count | No | No |
| Staff salaries | Full | No | Pay, and advances up to one salary | No | No |
| Complaints | Full | Full | No | Full | Own |
| Attendance, leave, visitors, mess, notices | Full | Full | No | Full | Own meals and notices |
| Close a month | Close | View | View | No | No |
| Inquiries | Full | Full | No | View, set status | No |

Owners and accountants must use an authenticator app. It is optional for others, on the My account page.

- **Add staff:** Users page. They replace the temporary password at their first sign-in.
- **Give a resident a portal account:** open the resident, then "Create portal account". Only the owner can do this. The resident signs in at `/portal` and sees only their own records.
- **Staff member lost their phone:** Users page, "Lost phone".
- **Owner lost their phone:** use a recovery code. Without one, run `npm run setup -- --reset-authenticator USERNAME` on the server computer.
- **Owner forgot the password:** set `ADMIN_USERNAME` and `ADMIN_PASSWORD`, then run `npm run setup`. Only that account is signed out.

```powershell
$env:ADMIN_USERNAME="your-username"
$env:ADMIN_PASSWORD="your new long password"
npm run setup
Remove-Item Env:ADMIN_USERNAME, Env:ADMIN_PASSWORD
```

## Fees, month by month

1. **Settings, once:** the usual due day, grace days, late fee and rounding. Each one stays "not set" until the owner fills it in, and the page says what happens until then.
2. **Fee plan, once for each resident:** open the resident and choose "Add to plan". Rent, mess and other items can be the same every month or charged by meter reading. A new price has a start date, so invoices already made never change.
3. **Every month:** Invoices, "Create monthly invoices". Check the preview, then issue. It covers residents with a confirmed booking in that month. Running it twice does not make a second invoice.
4. **When money arrives:** "Record payment". It pays the oldest invoice first, unless you start from one invoice. Anything extra is kept as credit and used on the next invoice.
5. **Following up:** Dues shows who owes and for how long. A reminder opens in WhatsApp in English, Urdu or Roman Urdu, and you send it yourself.
6. **Check-out:** a manager or accountant chooses "Prepare check-out" on the resident's page. Nothing moves until the owner approves the deductions and refund on the Approvals page. If the account changes first, it must be prepared again. The owner can also settle directly, with a reason. A final settlement cannot be undone.

Payments are never edited or deleted. A mistake is corrected with a linked reversal and a reason, and receipt numbers have no gaps. Deposits are the resident's own money and are never counted as fees.

Receipts and invoices print on A4 or thermal paper (58 or 80 mm). To get a PDF, choose "Save as PDF" in the print window.

Upgrading from version 1 turns each monthly fee into one invoice and, if something was received, one payment marked "Imported". Their due and payment dates show as not recorded, because version 1 did not keep them. The old table is kept, read-only, as `fees_v1`.

## Money out, month by month

1. **Settings, once:** the largest bill a manager may approve. Until it is set, every bill waits for the owner. Managers never approve their own bills, salaries or reversals.
2. **Cash and accounts, once:** the owner enters the opening balance of cash, bank, JazzCash and Easypaisa. Cash can be counted after that.
3. **Budgets, every month:** set an amount for each category, or copy last month's. A category warns at 80% and again at 100%.
4. **When a bill comes:** "Add expense". One bill can be split over several categories and can have photos. Mark it as paid, or give a date to pay by. A bill counts as spending, and money leaves an account, only after approval.
5. **Bills that come every month:** "Monthly bills" on the Expenses page fills in the form. Each bill can be entered once for a month.
6. **Salaries:** the owner sets each salary. The accountant pays it, in parts if needed, but never more than the salary.
7. **Every day:** "Count cash". Any difference needs a reason. Moving cash to the bank is "Move money", which is not income or spending.
8. **End of the month:** the owner closes it. A closed month cannot change or be opened again. Corrections go into the open month and point to the original.

Expenses are never edited or deleted. A mistake is corrected with "Reverse this expense", then a new entry.

Reports show **billed** figures (invoices and bills of the month, paid or not) and **received and paid** figures (money on the day it moved) separately. Do not add them together. Each report prints on A4, saves as PDF from the print window, and downloads as CSV for Excel.

## Rooms, residents and daily work

1. **Rooms, once:** give each room a building, a floor and its number of beds. The bed map then shows every bed for any night. Earlier bookings were given the lowest free bed. Nobody's room changed.
2. **New resident:** an inquiry becomes a resident with "Make resident", and the next form chooses the bed. Two people can never get the same bed for the same nights.
3. **Moving rooms:** use "Move room" on the resident's page. The room history is kept. Check the rent yourself, because the fee plan does not change.
4. **Check-out:** the resident's page has a guided check-out: the last day, the last fees, then the deposit.
5. **Every day:** the daily register has night and meal attendance, staff attendance, leave and visitors. A resident on leave is not counted for meals.
6. **Mess:** set the weekly menu once. "Meal numbers" shows how many will eat. Residents can only change meals in the portal after the owner sets the cut-off time in Settings. Kitchen stock counts quantities; its bills still go under Expenses.
7. **Complaints:** give each one a priority and a person. "Add the bill" links a repair cost to it.
8. **Payment proofs:** a resident sends the amount and transaction number. It counts as a payment only after staff approve it. The page warns if the same transaction number was used before.

**Documents and CNIC** are encrypted on disk, and only the owner and managers can open them. Each time one is opened, it is written to the audit log. When the owner sets a number of months in Settings, the documents and CNIC of residents who left longer ago are deleted each day. Older backups still contain them until those backups are removed.

The portal is in English and Urdu. The Urdu was written by a machine, so ask someone who reads Urdu well to check it first.

## The public website

The website has the design of the first website: moving pictures at the top, hostel rooms, flats, facilities, gallery, questions, map and request form. Room types, facilities, questions and rules come from the Website page. A section with nothing to show stays off the page.

`npm run website:first` puts the words of the first website on the page: 6 room types, 12 facilities and 14 questions. It makes a backup first and leaves alone what the owner has changed. The first website's made-up review, star rating, phone number and email are not used.

Until the owner adds photos, the page shows pictures from Unsplash. Each one is marked "Sample photo", because it is not a photo of the hostel. The first photo the owner adds replaces the samples in the slider and the gallery. A room type keeps its sample until it has its own photo.

1. **Settings, once:** phone, WhatsApp, email and address.
2. **Website page:** write the headline and a few sentences about the hostel. Check each room type and facility. They are the words of the first website. Hide anything that is not true.
3. **Prices:** a price appears only when you tick "Show the price on the website". Otherwise visitors are told to ask.
4. **Free places:** counted from the bookings. In Rooms and flats, choose which type each room counts as. You can turn this off.
5. **Photos:** add your own. The server makes small copies for phones and removes hidden data such as the location. Choose one as the main photo.
6. **Visit requests** arrive under Inquiries with the day the visitor chose.

The map is loaded from Google only when a visitor asks for it. Nothing else on the page comes from another site. The page has an Urdu version. What you write yourself is shown as you wrote it.

## The assistant

People can ask in English, Urdu or Roman Urdu: on the website, in the portal and in the dashboard ("Ask the assistant").

- **It never invents a fact.** A small trained model only decides what the question is about. The answer is a fixed sentence filled in from your records. If something is not published, it says so.
- **It sees only what the person may see.** It reads through the same checked addresses as the pages, with that person's own sign-in. A resident who asks about somebody else is refused.
- **It changes nothing.** It can fill in a visit request or a complaint, and the person checks and sends it. It cannot record payments, approve bills or change fees.
- **When it is not sure,** it asks one short question and offers the office's contact.
- **Chats** are deleted after 30 days, which you can change in Settings. People can delete their own chat at any time. A visitor's chat belongs to their browser only. Older backups still contain deleted chats until those backups are removed.
- **Learning:** nothing is learned by itself. On the Assistant page the owner reads questions that went wrong, takes out personal details and keeps the useful ones. They are used only when somebody trains the model again.

The model runs on this computer, in its own thread, and starts with the first question. Nothing is sent to an outside service. You can turn the assistant off in Settings.

**Friendlier wording (optional, off).** A second language model can reword finished answers. Run one on this computer with a server that has the OpenAI-style address `/v1/chat/completions`, put its address in `.env` as `ASSISTANT_WORDING_URL=http://127.0.0.1:8080`, then turn it on in Settings. Addresses on other computers are refused. A reworded answer is used only if every number, date and name in it matches the original. This was tested with a stand-in, not with a real language model, and no model was trained for it.

**Training again:** open `assistant/train.ipynb` in Google Colab and follow it. A free GPU is enough.

## Finding things, and the dark theme

Press Ctrl+K on any dashboard page to find a resident, room, receipt or invoice. The theme is on the My account page: light, dark, or the same as the device.

## Try it without touching real records

The quickest way is a practice copy filled with invented residents, three months of fees, bills and complaints:

```powershell
npm run build
npm run demo
npm run demo:start
```

Open http://localhost:3002. `npm run demo` prints one new random password for each demo account, only once. It writes to the folder `data-demo` and refuses the real `data` folder, a public server, and any database that already has records. Delete `data-demo` when you finish.

To practise with an empty copy instead, use another folder, because payments cannot be deleted. In a new PowerShell window:

```powershell
$env:DATA_DIR="data-test"
npm run setup
npm run dev
```

Setup asks you to create a practice owner. Close that window when you finish, so the next one uses your real `data` folder again. You can delete `data-test` at any time.

## Backups

The server makes one encrypted backup each day it runs, in `data/backups`, and checks that it opens and has the same totals. Daily backups are kept for 30 days, which you can change in Settings.

Photos and documents are encrypted in `data/files` and copied to `files` in the backup folder. Restore brings them back. They need the same `APP_KEY`.

These are on the same disk as your records. For a second copy, add a USB drive or synced folder to `.env` and restart:

```
BACKUP_OFFSITE_DIR=E:\hostel-backups
```

| Job | Command |
|---|---|
| Back up now | `npm run backup`, or the Backups page |
| Restore | `npm run restore -- "data\backups\FILE.backup" restored` |

Restore writes to an empty folder and never overwrites your records. To use the result, stop the server, rename `data` to keep it, and rename `restored` to `data`.

## Put it online

Use a computer or server with permanent storage and Node.js. A static-only host will not work. Run only one copy of the server for each data folder.

```bash
npm install
npm run build
npm run setup
npm start
```

The server listens on http://localhost:3001 and accepts connections only from the same computer. Put an HTTPS reverse proxy such as Caddy or Nginx in front of it, pass the original Host header, and set these in `.env`:

```
PUBLIC_ORIGIN=https://your-address
TRUST_PROXY=127.0.0.1
```

`PUBLIC_ORIGIN` turns on secure cookies and HSTS. Do not collect real residents' information over plain HTTP. All other options are explained in `.env.example`.

## Checks

| Command | What it does |
|---|---|
| `npm test` | Type check, unit tests and API tests, using temporary databases |
| `npm run test:browser` | Drives the built site in Microsoft Edge and saves screenshots in `previews`. Run `npm run build` first |
| `npm run build` | Checks packages for known vulnerabilities, then builds. Without internet, use `npm run build:offline` |
| `npm run docs` | Writes the permission table, address list and database diagram again. `npm test` fails if they are old |
| `npm run assistant:evaluate` | Scores the assistant's model on this computer |

## Where things are

- `shared/` holds the name and the permission table, used by both sides.
- `server/modules/` has one file for each area: sign-in, users, rooms, residents, bookings, inquiries, documents, resident portal, website, quick search, settings, audit log, backups. `operations/` has complaints, the register, the mess and notices. `billing/` has fee plans, invoices, payments, approvals and dues. `money/` has expenses, salaries, budgets, accounts, month close and reports.
- `server/lib/files.ts` checks, redraws and encrypts bill photos. It uses the `sharp` package, because redrawing a photo is the safe way to remove hidden data such as its location.
- `server/db/migrations/` has numbered database changes. Never edit one that has been applied. Add a new one.
- `server/assistant/` understands a question (`text.ts`, `model.ts`), runs the model in its own thread (`worker.ts`) and writes the answer (`answers.ts`).
- `assistant/` has the examples, the training scripts and the trained model. It is needed at run time only for `assistant/model/`.
- `server/cli/` has the setup, backup, restore, demo and docs commands.
- `src/public/` is the website and starts from `index.html`. `src/admin/` is the dashboard and `src/portal/` is the resident portal; both start from `app.html`. The website and the portal each keep their Urdu text in `urdu.ts`.
