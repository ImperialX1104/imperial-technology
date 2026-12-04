# IMPERIAL TECHNOLOGY

**BUILD LOUD. DEFEND HARD. SHIP TRANSPARENTLY.**

A security-first corporate website and controlled client portal built with React + Vite, Node.js + Express, and Supabase (PostgreSQL + Auth + private Storage).

## What is included

- Public corporate website with Home, Services, Security, Methodology, Work, About, Contact, and legal pages.
- Branded SVG logo and favicon.
- Client access-request workflow. Public registration never grants access.
- Supabase Auth sign-in; the Express API verifies the Supabase access token and reads roles from the database.
- Separate client and administrator sign-in entry points (`/login` and `/admin/login`) with server-verified roles. Administrator access requires Supabase AAL2 TOTP MFA; the admin login enrolls an authenticator on first use and challenges it on subsequent sign-ins.
- Administrator dashboard for approval/rejection, client workspace suspension, individual client-user suspension, project progress, report publishing, vulnerability findings, support queue triage and audit review.
- Client dashboard with tenant-scoped projects, published reports, vulnerability findings, private report downloads, support tickets and notifications.
- Private report file upload using short-lived signed upload URLs; client downloads use short-lived signed URLs after server-side membership checks.
- Server-side role checks, active-account checks, strict request validation, rate limiting, security headers, exact-origin CORS, no-store API responses and audit logging. Admin MFA is enforced both in Express authorization and the database `is_admin()` RLS helper.
- PostgreSQL schema with RLS policies, active-tenant membership checks, ticket/project tenant constraints and a private storage bucket.
- Bootstrap-admin script, environment templates, and deployment guidance.

## Important production boundary

This is a production-oriented starter implementation, not a claim that an unconfigured installation is production-ready. Before accepting real clients, you must configure Supabase, set secrets, provision the first administrator, configure a production origin, test the deployed RLS policies, configure backups/monitoring, and run the release checklist below. No security implementation can be certified from source code alone.

## Requirements

- Node.js 20.19+ or 22.12+
- npm 10+
- Supabase Free project
- Git

## 1. Create Supabase project

1. Create a project at https://supabase.com.
2. In Project Settings â†’ API, copy the Project URL, anon/publishable key, and service-role/secret key.
3. Keep the service-role key private. It belongs only in `server/.env`.
4. In Authentication â†’ URL Configuration, set your local site URL to `http://localhost:5173`. Add your deployed frontend URL later.
5. In Authentication â†’ Providers â†’ Email, configure email confirmation according to your chosen launch policy. For production, configure SMTP and use verified business email.
6. Run `supabase/migrations/001_initial_schema.sql` in the Supabase SQL Editor.
7. Then run `supabase/migrations/002_security_hardening.sql`. Do not skip this migration; the API approval workflow depends on its transactional RPC.

## 2. Configure environment

Copy:
- `client/.env.example` â†’ `client/.env`
- `server/.env.example` â†’ `server/.env`

Fill in the Supabase URL and anon key in the client env. Fill in Supabase URL, anon key, service-role key and exact CORS origin in server env. The API validates Supabase bearer tokens and does not create its own cookie session.

Never commit `.env` files.

## 3. Install and run

From the repository root:
```powershell
npm install
```

Or install each workspace:
```powershell
cd server; npm install; cd ../client; npm install; cd ..
```

Run both applications:
```powershell
npm run dev
```

Frontend: http://localhost:5173
API health: http://localhost:4000/api/health

## 4. Bootstrap the first administrator

Set `ADMIN_EMAIL` in `server/.env` to an email address you control. Create that user through Supabase Auth (invite or sign up), then run:

```powershell
npm run bootstrap:admin
```

The script looks up the exact email in Supabase Auth and assigns the `admin` role using the server-only service-role key. It refuses to create a new user and is safe to rerun. Never expose this script or service key to the browser.

## 5. Access-request lifecycle

1. Visitor submits the public access request form.
2. The request is stored as `pending`; it does not create an authenticated account.
3. Admin reviews the request in the admin dashboard.
4. On approval, the server creates a Supabase Auth invitation, then invokes a database transaction that creates the `client` profile, client workspace, membership and approved request state together. If the transaction fails, the newly invited Auth identity is deleted. The invite email is sent only if Supabase email delivery is configured.
5. On rejection, the request is marked rejected and an audit event is recorded.
6. Client signs in and can access only records permitted by their database membership and RLS.

## 6. Deploy on free tiers

Recommended initial split:
- Frontend: Vercel or Netlify free tier.
- API: Render free tier or another Node-compatible host (free services may sleep and have usage limits).
- Database/Auth/Storage: Supabase Free.

Set the frontend `VITE_API_URL` to the deployed API URL. Set the server `CLIENT_ORIGIN` to the exact deployed frontend origin. Set all server secrets in the hosting provider's secret manager. Update Supabase Auth Site URL and redirect allow-list. Add the API health route to monitoring.

Free-tier providers change quotas, sleep policies, and terms; verify current limits before launch. A free tier is suitable for initial validation, not a guarantee of uninterrupted production availability.

## 7. Release checklist

- [ ] Replace all placeholder company contact details and legal text.
- [ ] Configure a real domain and HTTPS.
- [ ] Configure production SMTP and verify invitation / password-reset flows.
- [ ] Confirm Supabase Auth supports TOTP MFA and test first-time enrollment and subsequent challenges for every administrator.
- [ ] Use a strong, unique Supabase service-role key and store it only in server secrets.
- [ ] Set `NODE_ENV=production`, `CLIENT_ORIGIN` to one exact origin, and `TRUST_PROXY=1` only behind a trusted proxy.
- [ ] Bootstrap admin, verify admin login, and test approval/rejection.
- [ ] Complete every negative and positive scenario in `SECURITY_TEST_PLAN.md`, including cross-client IDOR attempts and suspended-account tests.
- [ ] Test cross-client access attempts for every API and Storage object.
- [ ] Confirm RLS is enabled and policies match your actual business process.
- [ ] Configure database backups and recovery testing.
- [ ] Configure uptime/error monitoring and log retention.
- [ ] Run `npm run check` and dependency audit; resolve all high/critical findings.
- [ ] Verify private file upload/download and short-lived signed URL expiry.
- [ ] Have an independent security review and a restore test before storing sensitive client security reports.

## Security notes

- `/admin/login` is a separate administrator entry point. The API still checks the database role on every request; the route itself is not an authorization boundary.
- Client and workspace suspension are enforced on subsequent API requests through active profile and active client membership checks.
- All tenant-scoped server routes derive client IDs from authenticated membership. Client-supplied `client_id` values are never accepted for ticket creation.
- Private report download URLs expire after 60 seconds. Signed upload URLs are single-use and the storage bucket limits uploads to 15 MB and the configured MIME allow-list.
- Apply both SQL migrations in order. The API's transactional approval flow depends on the RPC introduced in migration 002.

- Admin authorization is resolved from the `profiles` table on the server; never trust a role sent by the browser.
- The Supabase service-role key bypasses RLS and must never be included in frontend code.
- The initial schema intentionally denies anonymous access to business data.
- File storage is private. Generate short-lived signed URLs only after server-side authorization.
- Do not upload secrets, credentials, exploit payloads, or client-sensitive data into public website forms.
- Security assessment reports can contain sensitive information; establish retention, access, encryption, and contractual handling requirements before production use.

## Project structure

```text
imperial-technology/
â”œâ”€â”€ client/                 # React + Vite application
â”œâ”€â”€ server/                 # Express REST API
â”œâ”€â”€ supabase/migrations/    # PostgreSQL schema and RLS
â”œâ”€â”€ brand/                  # SVG identity assets
â”œâ”€â”€ package.json
â””â”€â”€ README.md
```

## License

Private business project. Add your chosen commercial license and company legal details before public distribution.
