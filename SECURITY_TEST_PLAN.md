# Imperial Technology — Security Verification Plan

This is the minimum pre-launch test plan. Run it against a non-production Supabase project first. Use two separate client identities (Client A and Client B), one administrator, and a suspended client identity. Never test against client systems without written authorization.

## Identity and role boundaries

- [ ] A valid active client can sign in at `/login` and reach only the client workspace.
- [ ] A client attempting `/admin/login` is signed out and denied.
- [ ] An administrator attempting `/login` is signed out and directed to `/admin/login`.
- [ ] First-time admin sign-in enrolls TOTP; later admin sign-ins require a fresh AAL2 challenge.
- [ ] An administrator with an AAL1 token is denied every admin API and every RLS-protected admin data operation.
- [ ] A client calling every `/api/admin/*` endpoint receives HTTP 403.
- [ ] A missing, malformed, expired or revoked bearer token receives HTTP 401.
- [ ] An authenticated identity with no active profile receives HTTP 403.
- [ ] A suspended client profile loses API access on the next request, even if the browser still holds a previously issued Supabase access token.
- [ ] A client cannot change `role` or `status` by updating their profile through Supabase REST.
- [ ] A non-admin cannot bootstrap or promote an administrator.

## Tenant isolation / IDOR

Create Client A and Client B with separate workspaces, projects, reports, findings, tickets and notifications.

- [ ] Client A dashboard contains only Client A projects and counts.
- [ ] Client A cannot fetch Client B report findings by substituting Client B report UUID.
- [ ] Client A cannot download Client B report file by substituting Client B report UUID.
- [ ] Client A cannot read, update or mark Client B notifications as read.
- [ ] Client A cannot create a ticket against Client B project UUID.
- [ ] Client A cannot set an arbitrary client ID when creating a ticket (the API ignores no such client-supplied field and derives membership server-side).
- [ ] Client A cannot see Client B tickets or reports in the client portal.
- [ ] A suspended client workspace returns no tenant records to its members.
- [ ] A client member removed from `client_members` loses access immediately on the next request.
- [ ] Direct Supabase REST reads by Client A cannot return Client B records; confirm RLS is enabled on every application table.

## Administrator controls

- [ ] Only an active `admin` profile can review access requests, manage clients/users, projects, reports, findings, tickets or audit events.
- [ ] Rejected access requests never create Auth users, profiles, clients or memberships.
- [ ] Approval creates Auth invitation + profile + workspace + membership + approved request atomically at the database layer.
- [ ] Re-approving an already reviewed request returns HTTP 409.
- [ ] Suspending a client workspace prevents its members from accessing workspace data.
- [ ] Suspending an individual client user prevents their API access without affecting other workspace members.
- [ ] An administrator cannot suspend their own active account from the user control endpoint.
- [ ] Every privileged mutation creates an audit record. Confirm audit records contain no access tokens, passwords or service-role keys.

## Files and report confidentiality

- [ ] The `client-private` bucket is private; public URLs do not resolve.
- [ ] Upload URL issuance requires an active administrator and a real report ID.
- [ ] Upload rejects disallowed MIME types and files larger than 15 MB (also verify bucket enforcement, not just browser validation).
- [ ] A file path outside the report's client/project/report prefix cannot be attached.
- [ ] A client can obtain a download URL only for a published report belonging to their workspace.
- [ ] Signed download URL expires after 60 seconds.
- [ ] Draft report findings and draft files are not available to clients.
- [ ] Verify the uploaded file content independently; MIME metadata is not a malware scan. Add malware scanning before accepting untrusted documents at scale.

## API hardening

- [ ] Requests from unapproved browser origins fail CORS checks.
- [ ] Public access request endpoint is rate-limited to 5 requests/hour/IP; global API rate limit is enforced.
- [ ] Oversized JSON requests are rejected.
- [ ] Invalid UUIDs, enum values, overlong strings and unexpected update fields are rejected.
- [ ] API responses use `Cache-Control: no-store`.
- [ ] Production responses include HTTPS HSTS; confirm TLS termination and trusted proxy configuration before enabling `TRUST_PROXY=1`.
- [ ] Logs redact the Authorization header and do not include passwords, signed URLs, report contents or secrets.
- [ ] Run `npm audit` and resolve all high/critical vulnerabilities before launch.

## Release evidence

Record the test date, deployment commit, Supabase migration versions, tester, pass/fail result and sanitized evidence. Any failed isolation test is a release blocker. This checklist is not a substitute for an independent penetration test, database backup/restore test, legal review or monitoring configuration.
