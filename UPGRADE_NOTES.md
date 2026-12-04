# Upgrade notes — Imperial Technology

This archive was upgraded in place. The existing public website, branding, React/Vite + Express/Supabase architecture, environment templates, original schema, deployment manifests and setup documentation have been retained.

## Added and expanded

- Separate `/login` and `/admin/login` entry points. Admin TOTP enrollment/challenge is required; Express and RLS both require signed AAL2 claims.
- Admin access-request review and transactional client provisioning through `complete_client_approval` in migration 002.
- Admin client workspace and individual client-user suspend/reactivate controls.
- Admin project register, creation, status and progress controls.
- Admin report creation, publish/unpublish, finding creation/status updates and private file upload.
- Client published report/finding views and short-lived private report downloads.
- Admin support queue with priority/status controls; client support ticket creation.
- Client notifications and mark-as-read action.
- Additional server validation, rate limiting, no-store API headers, stricter RLS policies, active-tenant checks and ticket/project tenant consistency trigger.
- Expanded service catalogue covering web design, frontend, backend/API, websites/web applications, web application penetration testing, API security, vulnerability assessment, hardening, maintenance and retesting.
- Security test plan and upgrade notes.

## Preserved

All original archive files remain in the project. Existing branding assets, public page structure, original CSS foundation, deployment files and original initial migration were not removed.

## Important

Apply migrations 001 and 002 in order. Do not deploy this code with the original migration alone. Configure Supabase, email delivery, environment secrets, MFA policy, backups, monitoring and production origins before onboarding real customers. See `README.md`, `SECURITY.md` and `SECURITY_TEST_PLAN.md`.
