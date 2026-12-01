# ByteZone Connect

ByteZone Connect is the existing public website plus a Node.js operations portal for device rentals, inventory/POS, private-content removal requests, and ByteZone POS inquiries.

## Run locally

Requirements: Node.js 20 or newer and npm.

1. Run the setup helper to create `.env` with a randomly generated encryption key:

   ```powershell
   npm run setup
   ```

   The helper does not overwrite an existing `.env`. Back up the generated key securely; losing it makes encrypted profiles, fingerprint templates, inquiries, tickets, and vault uploads unreadable.
2. Install and start:

   ```powershell
   npm install
   npm start
   ```

   The site is at `http://localhost:3000/`; the operations portal is at `http://localhost:3000/ops`.

   If you are previewing `index.html` using VS Code Live Server on port 5500, keep the Node server running as well. The portal menu link automatically opens the app server at port 3000; Live Server by itself cannot run the API or portal.
3. Stop the local server before creating the first admin or staff account in a terminal, then restart it afterward:

   ```powershell
   npm run create-user
   ```

   Use the `admin` role for device pricing, inventory and reports, and takedown ticket management. Customer accounts can register from the portal.

`npm start` builds the Tailwind stylesheet and runs pending migrations. `npm run build` (or `npm run build:netlify`) creates the static Netlify deployment output in `dist/`; `npm run build:css` only compiles the portal stylesheet. `VITE_API_URL` is not used: this is not a Vite app, and Netlify proxies `/api/*` to Railway using its server-side `BYTEZONE_BACKEND_URL` and `BYTEZONE_PROXY_SECRET` settings. To apply migrations separately, stop the app first and use `npm run migrate`. `npm test` runs the focused API/security tests.

## Security and operations

- Customer profiles, rental customer snapshots, POS inquiries, takedown URL/details, and biometric templates use AES-256-GCM field encryption. Email lookup uses a keyed HMAC; passwords use scrypt hashes. Uploaded evidence is encrypted before it is written to `storage/vault/`; it is never served as a public static file.
- `BYTEZONE_ENCRYPTION_KEY` must be a 64-character hexadecimal key. Configure it through a secret manager in production. Do not rotate or replace it without a tested re-encryption/backup plan.
- Configure HTTPS in production and set `NODE_ENV=production` so session cookies are Secure. Store `data/` and `storage/` on restricted, encrypted disks and include them in protected backups.
- The database currently uses a single-process, pure-WASM SQLite adapter for local/small-site use. A sidecar lock prevents app or CLI processes using this module and the same canonical database file from opening it simultaneously. Direct external SQLite writers are not coordinated. Every write persists the SQLite image; for high-volume or multi-instance production, replace this adapter with a managed transactional database before launch.
- Money is integer MWK. Default rentals are Laptop 6,700 MWK/hour, Desktop PC 4,000 MWK/hour, Gaming PC 5,999 MWK/hour, and PS5 Gaming Console 15,000 MWK/day. Rental charges round up to a full billing interval with a one-interval minimum.
- POS payment methods record staff-confirmed cash/mobile-money/card sales; no payment processor is connected. The MWK 4,900,899 package button records a payment inquiry, not a charge.
- Removal requests require an HTTPS URL, written ownership explanation, and evidence file. Staff manually review and update statuses; the system does not automatically contact websites or guarantee removal.

## Website and business analytics

- Public website analytics is opt-in. The notice is shown on the public homepage; visitors can change their choice from its footer privacy settings. The tracker honors Global Privacy Control and Do Not Track, excludes Analytics and operations pages, and sends only page-view events with a normalized path, coarse device category, and referrer category.
- Random first-party visitor and session UUIDs are generated only after consent. The server stores keyed HMAC digests, not the raw IDs, IP addresses, full user-agent strings, customer identifiers, or referrer URLs/query strings. Country reporting remains unavailable until a trusted country source is configured.
- The public `POST /api/analytics/events` collector is write-only, CSRF/origin checked, limited to 60 requests per 15 minutes per client IP, and accepts at most 20 small page-view events per batch. Duplicate event IDs are ignored. All report reads use `GET /api/admin/analytics` and require administrator authentication; that endpoint returns aggregates and de-identified activity only.
- Migration `005_website_analytics.sql` adds the event table, collection-start metadata, and reporting indexes without changing existing business tables. Event data is retained for 90 days by default; `BYTEZONE_ANALYTICS_RETENTION_DAYS` can be set from 1 to 730 days. Cleanup runs hourly and on server startup. No historical visitor data is backfilled.
- Dashboard date filters use UTC calendar days. POS revenue is sourced from recorded sales and is not independently processor-verified. Rental payments are reported separately from POS sales; their combined total is explicitly labeled as money collected. Repeat rental customers are calculated from rental records; repeat POS buyers are unavailable because POS sales have no customer link.
- The dashboard also shows an explicitly labeled illustrative planning model for daily, weekly, and monthly traffic, POS sales, hourly laptop rentals, customer sign-ups, and public laptop/server products. It is generated client-side, refreshes with the dashboard, is never saved to the database, and is excluded from the spreadsheet export. Its 78%/22% revenue-direction split is a requested scenario assumption, not measured growth or a forecast; only the separately labeled recorded figures represent actual business records.
- The SQL.js adapter still exports the database image on each committed write. Collector batches are inserted in one transaction, but this design and its in-memory rate limiter are intended for the existing single-process, low-volume deployment; monitor storage and write load, and move to a managed transactional database before traffic requires multiple backend instances.

## Fingerprint scanner bridge

No DigitalPersona or SecuGen vendor SDK is included. Install and secure a local bridge using the scanner manufacturer's licensed SDK, then set `BYTEZONE_SCANNER_URL` and `BYTEZONE_SCANNER_TOKEN`. The bridge contract is:

- `GET /health` with `Authorization: Bearer TOKEN` returns HTTP 200 when a scanner is ready.
- `POST /enroll` with `{ "subjectId": "<user id>" }` captures a fingerprint and returns `{ "template": "<base64 template>" }`.
- `POST /verify` with `{ "subjectId": "<user id>", "template": "<base64 template>" }` performs the scan/match and returns `{ "matched": true|false }`.

The bridge must not retain or log templates. Keep it bound to loopback or use HTTPS and a strong token. The app encrypts templates in the database; it never stores fingerprint images. If no bridge is configured or available, password verification is used. A failed fingerprint match is not treated as scanner failure.

## Deploy the portal online (Netlify + Railway)

Netlify serves the marketing site as static files; it cannot run `server.js` or retain the SQLite database and evidence files. `netlify.toml` now routes `/ops`, portal assets, and `/api/*` through a Netlify Function to the Railway Node service. The build publishes only the approved static website assets, not the application source. Railway runs the existing Node application with persistent storage for the database and encrypted evidence vault.

1. Deploy this repository as a new Railway service using the repository root. Railway reads `railway.json`; wait for its generated HTTPS domain, for example `https://your-service.up.railway.app`.
2. Add a Railway volume mounted at `/app/data`. Set these Railway service variables:
   - `NODE_ENV=production`
   - `BYTEZONE_DATABASE_PATH=/app/data/bytezone.sqlite`
   - `BYTEZONE_VAULT_PATH=/app/data/vault`
   - `BYTEZONE_ENCRYPTION_KEY` to a new 64-character hexadecimal key
   - `BYTEZONE_PROXY_SECRET` to a new random value of at least 32 characters
   - `BYTEZONE_PUBLIC_ORIGIN` to the exact HTTPS origin of the Netlify site, without a trailing slash (for example `https://your-site.netlify.app`)
3. In Netlify site settings, configure the same repository and root base directory. Add these Functions environment variables (not client/build variables):
   - `BYTEZONE_BACKEND_URL` set to the Railway HTTPS domain
   - `BYTEZONE_PROXY_SECRET` set to the exact same secret as the Railway service
   Deploy or trigger a new deploy so both the static build and function receive the configuration.
4. Open `https://your-site.netlify.app/ops`. Netlify `/api/health` should return `{"status":"ok"}`. Sign in with `gomesshumba97@gmail.com` using Google to provision the primary admin account; the verified address is automatically assigned the admin role. Use `npm run create-user` in a Railway maintenance shell for any additional staff or admin accounts.

To reset an existing administrator's password, run `npm run reset-admin` in a controlled Railway maintenance shell with the production environment and database volume attached at `/app/data`. Stop the application first; the command also acquires an exclusive database lock and refuses to run while another process using the shared database module has the database open. It requires `NODE_ENV=production`, `BYTEZONE_DATABASE_PATH=/app/data/bytezone.sqlite`, an existing SQLite database file that resolves to that exact path, and `BYTEZONE_EXPECTED_VOLUME_ID` set to the intended Railway volume ID. Create `/app/data/.bytezone-volume-id` on the verified volume with that same ID as its contents; the command checks that this is a regular file on the mounted volume and that its value matches the configured ID. The marker is operator-managed and does not independently prove Railway volume identity, so verify the attached volume in Railway before resetting. It updates only the matching administrator's password hash and does not create accounts. Other tools that bypass the database module are not coordinated by its lock.

On Railway `SIGTERM` (and local `SIGINT`), the server stops accepting new requests, waits for the HTTP server's close callback, and only then closes the database and releases its lock. This drain has no application timeout and does not force-close active requests. Wait for the service to finish stopping before starting maintenance. If Railway forcibly terminates the process before graceful shutdown completes, the lock may remain; do not remove it until confirming the service and all database tools are stopped, then remove only that database's stale `.lock` file before restarting or rerunning a maintenance command. The normal application start command does not perform stale-lock cleanup.

Google sign-in is available on the `/ops` login page using Google Identity Services. The app uses the ByteZone Client ID by default (or `GOOGLE_CLIENT_ID` if set), and verifies Google ID tokens on the backend; this flow does not require a client secret or OAuth redirect URI. In Google Cloud, configure the Web application OAuth client with `https://bytezoneconnectmw.netlify.app` as an authorized JavaScript origin. Set `BYTEZONE_PUBLIC_ORIGIN=https://bytezoneconnectmw.netlify.app` on Railway so the app can validate sign-in requests from the live site, then redeploy the service. Verified Google accounts are created as customers, except `gomesshumba97@gmail.com`, which is always the primary admin. The admin dashboard includes customer management, all rentals and sales, and removal-request review.

The Railway domain is intentionally not hard-coded in the repository: it is assigned when the service is created. Keep the proxy secret and encryption key in the two hosts' secret/environment settings, never in Git. The Railway volume is required; the service refuses to start in production without the proxy secret and HTTPS public origin.

## Database migrations

Ordered SQL migrations live in `migrations/` and are recorded in `schema_migrations`. The initial migration creates users/sessions, rental devices/history/payments, inventory/sales, removal tickets, encrypted vault-file metadata, and POS purchase inquiries. The first run seeds the four default rental devices.
