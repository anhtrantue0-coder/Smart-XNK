# Security patch notes – SmartXNK Auth

## Implemented in this package
- Replaced shared admin password/sessionStorage with Supabase Auth sessions.
- Added signup/login UI; Supabase confirmation-email setting controls verification.
- Added `/api/config` exposing only Supabase URL + publishable anon key.
- Added backend JWT verification (`api/_auth.js`) and role lookup from `user_roles`.
- Shipment list is scoped to `owner_id` for users; admins can see all rows including legacy rows.
- New shipment writes assign the authenticated user's UUID. Existing rows are not auto-claimed.
- Policy reads remain public; policy writes require Admin.
- Gemini API requires a valid authenticated user and includes a basic per-instance request throttle.
- Admin can list users and change user roles in the Admin panel.

## Required environment variables
`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`.

## Critical deployment sequence
Do not deploy this frontend/backend before applying `supabase_auth_migration.sql` to the intended Supabase project and setting `SUPABASE_ANON_KEY` in Vercel. If deployed before migration, `/api/data?type=me` will fail because `user_roles` does not exist. Apply the migration only after taking a database backup.

## Important legacy data behavior
Existing shipments remain in place with `owner_id = NULL`. They are visible only to Admin. No automatic ownership assignment is performed.

## Static validation performed
- Node syntax check passed for `api/data.js`, `api/gemini.js`, `api/_auth.js`, `api/config.js`.
- Inline JavaScript syntax check passed for `public/index.html`.
- No live Supabase connection, SQL execution, Git push, or Vercel deployment was performed.
