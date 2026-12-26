# VIP Cheema Brand Boys Hostels and Flats

Public website and private hostel dashboard. Records are kept in one SQLite file on your computer or server. No separate database is needed.

**Status:** stage 1 of 6 (foundation) is built. Fees still use the version 1 monthly records. Invoices, payment records, expenses, the resident portal and the assistant come in later stages.

## Start on Windows

You need Node.js 22.13 or later (24 recommended). Open this folder in VS Code, open its terminal, then run:

```powershell
npm install
npm run setup
npm run dev
```

`npm run setup` asks for the owner's username and password. There are no default passwords. Open http://localhost:5173 for the website and http://localhost:5173/admin for the dashboard. Press Ctrl+C to stop.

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
| Users, settings, audit log, backups | Full | No | No | No | No |
| Rooms, residents, bookings | Full | Full | View | View | No |
| Fees | Full | Add, raise | Add, raise | View | No |
| Lower a fee or a received amount | Yes | No | No | No | No |
| Inquiries | Full | Full | No | View, set status | No |

Resident accounts are supported by the server, but the resident portal opens in stage 4. Owners and accountants must use an authenticator app. It is optional for others, on the My account page.

- **Add staff:** Users page. They replace the temporary password at their first sign-in.
- **Staff member lost their phone:** Users page, "Lost phone".
- **Owner lost their phone:** use a recovery code. Without one, run `npm run setup -- --reset-authenticator USERNAME` on the server computer.
- **Owner forgot the password:** set `ADMIN_USERNAME` and `ADMIN_PASSWORD`, then run `npm run setup`. Only that account is signed out.

```powershell
$env:ADMIN_USERNAME="your-username"
$env:ADMIN_PASSWORD="your new long password"
npm run setup
Remove-Item Env:ADMIN_USERNAME, Env:ADMIN_PASSWORD
```

## Backups

The server makes one encrypted backup each day it runs, in `data/backups`, and checks that it opens and has the same totals. Daily backups are kept for 30 days, which you can change in Settings.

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

## Where things are

- `shared/` holds the name and the permission table, used by both sides.
- `server/modules/` has one file for each area: sign-in, users, rooms, residents, bookings, fees, inquiries, settings, audit log, backups.
- `server/db/migrations/` has numbered database changes. Never edit one that has been applied. Add a new one.
- `server/cli/` has the setup, backup and restore commands.
- `src/public/` is the website and `src/admin/` is the dashboard.

The room photos on the public site are still stock examples, and its statements about facilities have not been confirmed by the owner. Both are due in stage 5.
