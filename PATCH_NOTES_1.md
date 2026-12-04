# Patch 1 — build and dependency audit fixes

- Removed the duplicate `supabase` import in `client/src/pages/Portal.jsx` that caused the reported esbuild failure.
- Updated `react-router-dom` to `^7.18.7`, the patched version suggested by the supplied audit output.
- Updated `zod` to `^4.6.7`, the patched version suggested by the supplied audit output.
- Migrated `z.string().date()` to the Zod 4 `z.iso.date()` validator.
- Declared Node.js 20+ as the project runtime baseline for React Router 7.

These changes address the reported source-level build blocker and dependency versions, but must still be verified with a fresh install, `npm audit`, and production build in the deployment environment. Do not use `npm audit fix --force`.
