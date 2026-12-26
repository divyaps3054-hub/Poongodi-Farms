# Poongodi Natural Farm

Full-stack farm management app with a browser frontend and a Node.js backend. The backend uses the existing Supabase `public.farm_records` table; JSON files are retained for legacy migration and local backups.

## Run locally

1. Install Node.js 18 or newer.
2. Open a terminal in this folder.
3. Run `npm start`.
4. Open <http://localhost:3000>.

No database package or build step is required. The server creates the `data/records.json` file automatically on first start.

## API

- `POST /api/login` - validates email/password credentials with Supabase Auth and returns a session.
- `POST /api/auth/refresh` - refreshes a Supabase Auth session.
- `POST /api/auth/google/token` - validates a Google ID token with Supabase Auth.
- `POST /api/logout` - revokes the current Supabase Auth session.
- `GET /api/records` - returns the shared farm records after session validation.
- `POST /api/records` - creates a record.
- `PUT /api/records/:id` - updates a record.
- `DELETE /api/records/:id` - deletes a record.

The frontend uses these endpoints for login, daily data, history, dashboard, and reports. Profile photos remain local to the browser because they are presentation preferences rather than farm records.

## Account setup

Email/password and Google sign-in use Supabase Auth directly. Email/password login is not restricted to a configured email list; Supabase validates each account and password. New account creation requires Supabase Auth sign-ups to be enabled. Only authenticated Supabase accounts can read, add, edit, or delete shared farm records. `FARM_USERS` is only used for optional login-alert email matching and is not an authentication allowlist. GitHub Pages calls the Render backend; passwords are sent only to Supabase Auth and are never compared or stored by the frontend or this server.

## GitHub Pages and shared data

GitHub Pages cannot run `server.js`, and browser `localStorage` is device-specific. To share the same records between a laptop and a mobile phone, deploy `server.js` to a Node hosting provider and set its URL in [backend-config.js](./backend-config.js):

```js
window.FARM_API_URL = "https://your-backend-host.example.com";
```

The backend supports CORS through `ALLOWED_ORIGIN`. Set that environment variable to the GitHub Pages origin in production.

### Deploying the shared backend on Render

1. Open Render and choose **New > Blueprint**.
2. Select this GitHub repository and deploy [render.yaml](./render.yaml).
3. Copy the generated service URL.
4. Put that URL in [backend-config.js](./backend-config.js), then commit and push:

```js
window.FARM_API_URL = "https://poongodi-farms-api.onrender.com";
```

The existing Supabase database is shared by all devices. The Render disk remains available for legacy JSON migration and backups.

### Supabase Auth and database security

Configure these Supabase Auth settings without recreating the project or database:

1. Enable new user sign-ups in Supabase Auth so visitors can create accounts with email/password or Google.
2. Configure the Google provider with the same OAuth client ID used by `backend-config.js`, and its client secret in Supabase. In Google Cloud, add `https://divyaps3054-hub.github.io` as an authorized JavaScript origin and `https://tslrqgojisjqeyrnqdeg.supabase.co/auth/v1/callback` as an authorized redirect URI.
3. In Supabase Auth URL Configuration, allow `https://divyaps3054-hub.github.io/Poongodi-Farms/` as a redirect URL for email confirmations.
4. Run [farm_records_rls.sql](./supabase/farm_records_rls.sql) in the Supabase SQL Editor. It enables RLS on the existing `public.farm_records` table, denies `anon` access, and allows authenticated users to access the shared records. It does not drop or recreate tables or rows.
5. Run the read-only checks in [verify_farm_records_rls.sql](./supabase/verify_farm_records_rls.sql) and confirm `farm_records` has RLS enabled and the authenticated access policy is present.

Set these Render environment variables:

- `SUPABASE_URL` - the existing Supabase project URL.
- `SUPABASE_ANON_KEY` - the project's public/anon API key; keep it in Render for the backend flow.
- `SUPABASE_SERVICE_ROLE_KEY` - server-side only; used only for the existing legacy JSON-to-Supabase fallback. Never put it in frontend files.
- `FARM_USERS` - optional legacy account list used only for login alerts; it does not restrict authentication or farm data access.
- `GOOGLE_CLIENT_ID` - the same OAuth client ID used in `backend-config.js` and Supabase. `ALLOWED_ORIGIN` should remain `https://divyaps3054-hub.github.io`.
- `RESEND_API_KEY` is optional and only used for existing login-alert emails.

Supabase Auth stores and verifies passwords. Email/password registration is available on the login page; when email confirmation is enabled, users must confirm before signing in. Google login can create a Supabase user when sign-ups are enabled. All authenticated users can view, add, edit, and delete the shared farm records. The existing farm records are not modified by the auth/RLS setup.

Dashboard and History use the same cumulative stock ledger by `YYYY-MM-DD` for quail egg boxes, Nattu Koli eggs, and quail meat/birds. The Dashboard displays quail egg-box stock; each History date shows that day's current stock as previous closing stock plus production minus sales. History retains stock details for all categories. The legacy `quailMeatAvailable` value is treated only as the initial stock snapshot; later dates use cumulative production, sales, and recorded quail mortality. The daily form offers to update an existing date's record rather than add another, and the API rejects duplicate dates; older records are not deleted. No database migration is required.

Actual provider and RLS behavior must be verified against the configured Supabase project after Render variables and dashboard settings are applied.
