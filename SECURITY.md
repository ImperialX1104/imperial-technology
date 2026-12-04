# Security policy and responsible disclosure

## Scope and authorization

Only systems owned by Imperial Technology or explicitly authorized in writing are in scope for testing. Client testing requires signed authorization, documented assets, exclusions, test windows, emergency contacts, test intensity and rules of engagement. Never perform testing beyond written scope.

## Reporting

Send suspected vulnerabilities to the business security contact after replacing placeholder contact details on the website. Do not include credentials, personal data, client secrets or exploit details in public channels.

## Platform security operations

- Keep dependencies patched; review advisories and run `npm audit` before every production release.
- Keep the Supabase service-role credential exclusively in the API host's secret manager.
- Rotate secrets immediately after suspected exposure.
- Enable and require MFA for administrator identities in Supabase Auth before production onboarding. The application enrolls/challenges TOTP for administrator entry and checks the signed AAL2 claim in Express and the database RLS helper. Verify TOTP setup and recovery procedures before production.
- Review administrator membership and audit logs regularly; use named individual admin accounts, never shared credentials.
- Test RLS and API tenant boundaries after schema or authorization changes.
- Keep database backups and test restoration.
- Configure uptime/error monitoring, alerting and log retention.
- Treat reports, findings, uploaded files and signed URLs as confidential client data.
- Verify uploaded files and introduce malware scanning before accepting untrusted documents at scale. Storage MIME/size constraints are not malware scanning.
- Establish retention, deletion, incident response and contractual handling requirements before storing client security reports.

## Release criteria

Use `SECURITY_TEST_PLAN.md` for minimum negative and positive tests. A failed cross-tenant authorization test is a release blocker. `RELEASE_STATUS.md` records checks performed on the supplied source archive and checks that require live infrastructure. An automated checklist is not a certification or substitute for an independent security review.
