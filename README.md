# VIP Cheema Boys Hostels & Flats

Original public website, extended with a private admin dashboard and persistent SQLite database.

## Requirements
- Node.js 22.13 or later (Node 24 recommended).
- npm (included with Node.js).
- No MongoDB, Python or separate database installation is needed.

## Run on Windows (PowerShell)
Open this project folder in VS Code and open its terminal:

```powershell
npm install
$env:ADMIN_USERNAME="admin"
$env:ADMIN_PASSWORD="replace-this-with-your-own-strong-password"
npm run setup
Remove-Item Env:ADMIN_PASSWORD
npm run dev
```

Choose your own password with at least 12 characters. Setup creates the account; running it again with the same username resets that password and signs out all sessions. Keep your credentials private. There are no default login credentials.

Open the Vite URL shown in the terminal (normally http://localhost:5173). Click **Admin Login**, or visit http://localhost:5173/admin, and sign in with your chosen credentials. Keep the terminal running. Ctrl+C stops both servers.

macOS / Linux first-time setup:

```bash
npm install
ADMIN_USERNAME=admin ADMIN_PASSWORD='replace-this-with-your-own-strong-password' npm run setup
npm run dev
```

## Using the dashboard
1. **Rooms & flats:** Add actual unit numbers, type, resident capacity, monthly rate and maintenance status. No fictional rooms or student records are preloaded.
2. **Residents:** Add student/resident names, phone numbers, optional email and notes.
3. **Bookings:** Select a resident and unit, then check-in and check-out dates. Confirmed bookings reserve one resident space. Overlapping bookings cannot exceed capacity, and one resident cannot hold overlapping confirmed bookings. Cancel or complete bookings to release their reservations.
4. **Student fees:** Add one record per resident/month. Enter total fee and total received; status is calculated as Paid, Partial or Unpaid. Edit the cumulative amount received after each payment and optionally record a receipt/reference. These are admin-recorded payments, not an online payment gateway.
5. **Inquiries:** The public website's existing form now saves requests. Set each request to New, Contacted or Closed. An inquiry does not automatically confirm a booking; add the resident and booking after checking their requirements.
6. **Overview:** See rooms/flats, units with available space, occupied units, available spaces, active residents' bookings, fee balances and new inquiries.

Only signed-in admin users can access resident, booking and fee records or change payment status. Students do not have separate accounts in this version. Multiple admin accounts can be created by running setup with different usernames. All admins have the same management permissions.

Availability is calculated for today in Pakistan time; a partially occupied shared room can be both occupied and available. A booking's check-in is inclusive and check-out is exclusive. Future dates are checked when saving a booking. For a flat rented as one exclusive unit, use capacity 1 and record the lead tenant. Monthly unit rates are informational: monthly student invoices are entered manually so negotiated rates can differ. Fee totals cover all entered months. Booking and fee history is retained; records referenced by history cannot be deleted. Set a booking's status to Completed after departure.

## Data and backups
The server creates `data/hostel.sqlite` on first run. Data survives browser refreshes and server restarts and is shared across clients of the same server. Stop the server and back up the entire `data` directory regularly. Never delete it or make it publicly downloadable. The delivered ZIP contains no account credentials or resident data.

## Production / hosting
```bash
npm run build
npm start
```
The Node server serves the built website and API together at http://localhost:3001. `/admin` also works directly. Use a Node-capable host with persistent disk storage for `data`; a frontend-only static host is insufficient. Set `PORT` if needed, `DATA_DIR` for a persistent absolute storage path, and `COOKIE_SECURE=true` when serving through HTTPS. Configure the HTTPS reverse proxy to preserve the original Host header. Use HTTPS before collecting real resident information online. Authentication uses scrypt password hashes, HttpOnly SameSite cookies, expiring database-backed sessions, same-origin write checks and login throttling. Run only one application instance against this local database; clustered hosting requires a shared database and shared rate limiter.

## Verification
```bash
npm test
npm run build
```
The backend integration test uses an isolated temporary database, exercises authentication, access protection, CSRF rejection, records, booking capacity, adjacent dates, cancellations, fee validation, duplicates, history protection, inquiry storage, restart persistence and logout. It deletes only its own temporary test directory.

## Project structure
- `src/main.jsx` — original public website and working inquiry form
- `src/Admin.jsx`, `src/admin.css` — admin interface
- `server/server.mjs` — API, authentication, SQLite storage and production server
- `server/dev.mjs` — starts API and Vite together
- `server/test.mjs` — isolated backend integration tests
- `vite.config.js` — React build and development API proxy

The original demo photos, contact values, map and property-policy placeholders remain; replace them with verified property information before launch.

## Follow-up verification
The admin interface was exercised in a real headless browser: login, room creation, resident creation, booking creation, recording a partial fee payment, updating it to Paid, logout, and loading the public homepage. Desktop and mobile layouts were inspected. The `previews` folder contains screenshots with temporary test data; this data is not included in the application database. The production server's path validation was corrected to use platform-independent path separators for Windows compatibility. Windows itself was not available for execution testing.
