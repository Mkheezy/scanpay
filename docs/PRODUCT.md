# Kelzi product — ordering and payment integration

The app uses the clean `/app` address. Legacy `/app.html` and `/app/` links redirect to it while preserving table query parameters. Website sign-in links and newly generated table QR codes use `/app`.

The website explains Kelzi. The existing demo simulates the experience. The new application at `/app` saves restaurant accounts, menu items, table visits and guest orders in its own database tables. Its orders are not demo receipts or browser-only records.

## Working scope

- Restaurant owner registration (invitation code required on Vercel), password sign-in and session revocation.
- Create and edit menu items, prices, categories and availability. Three illustrative stock photos or a neutral placeholder; custom photo uploads are not implemented yet.
- Create tables, download printable SVG QR codes, and open the actual guest menu.
- Guests submit orders from a table's QR link. The server calculates prices and rejects changed or unavailable menu items.
- An idempotency key survives an uncertain submission in session storage. Retrying retrieves the same order instead of creating another ticket. There is no offline/simulated order fallback.
- Staff see their venue's queue and move orders through Received → Preparing → Ready → Served. Cancellation requires a reason. Stale edits are rejected.
- Staff explicitly record money already collected at the venue. This does not charge cards or verify external payment settlement. Paystack hosted checkout is implemented for one served order in full, with each restaurant mapped to its own approved settlement subaccount. Online payments remain off until provider setup and testing are complete; see [payment setup and rollout](PAYMENTS.md).
- A new table visit invalidates previous guest access and is blocked while orders are unresolved or unpaid.
- Each table has its own guest cookie, and order requests are bound to the table visit. Guest and owner cookies are separate, HttpOnly, SameSite Strict and secure on HTTPS. Passwords use salted scrypt; session tokens are stored as hashes. Orders and prices are tenant scoped. Audit events record order and manual payment actions.

## Local use

From the repository root:

```sh
npm ci
npm --prefix backend ci
npm run product
```

Open `http://127.0.0.1:4326/app`. Choose **Set up your restaurant**, create your own account, then add menu items and tables. Local onboarding does not require an invitation code. Default data lives in `backend/.data/kelzi-product` and persists across restarts. A test kitchen used for QA is stored separately under `backend/.data/kelzi-product-qa`; it is not provisioned for real accounts or deployed.

For a PostgreSQL instance, set `DATABASE_URL`. For remote use, run with HTTPS `APP_ORIGIN`, a PostgreSQL connection, and `NODE_ENV=production`. Localhost QR links are only reachable on the same computer; use a deployed HTTPS origin for guest phones.

## Vercel and Neon

The Vercel function is `api/product.ts`; the static site remains in `public/`. The function is reached through `/api/product?route=/…`, using the same HTTP contract as the local application. `.vercelignore` includes the product backend source and schema. The root package installs function dependencies; the function bundles `backend/src/product/schema.sql`.

1. Connect a Neon PostgreSQL database to this Vercel project. Prefer a pooled connection URL. Keep Preview and Production data separate.
2. Configure `DATABASE_URL`, `APP_ORIGIN` and a private `KELZI_ONBOARDING_KEY` in Vercel. `APP_ORIGIN` must be the deployed HTTPS host, e.g. `https://www.kelzi.co.za` after DNS works. Preview deployments use their Vercel-provided host.
3. Deploy branch `product/kelzi-web-app` as a preview first. The API fails closed with a setup message if PostgreSQL or the HTTPS origin is missing. It never silently uses an ephemeral database on Vercel.
4. The first database request creates the product tables transactionally, with an advisory lock for concurrent PostgreSQL cold starts. Confirm `/api/product?route=/health` returns database ordering.
5. Create a restaurant account with the private onboarding code, then run a real two-device QR/order/kitchen test before a venue pilot.

Reference: [Vercel Node.js runtime](https://vercel.com/docs/functions/runtimes/node-js) and [including files in functions](https://vercel.com/kb/guide/how-can-i-use-files-in-serverless-functions).

### Direct Neon setup

Neon is provisioned independently of Vercel under the owner's Free account. Project `kelzi` (`green-fog-63270268`) uses PostgreSQL 17 in `aws-us-east-1`, matching the existing Vercel deployment region. Its `main` branch is reserved for production; `development` is for local development and verification. Both have the product schema, with no seeded restaurant accounts or orders in the public schema.

On the setup computer, `.env.neon.local` contains the pooled development connection, local origin, a private onboarding key, and an unpooled `KELZI_TEST_DATABASE_URL`. `.env.neon.production` contains the separate production connection, `https://www.kelzi.co.za` origin and its own onboarding key. These files have owner-only permissions and are ignored by Git. Do not commit, share or put them in the static build. The Neon CLI sign-in is stored locally under ignored `.data/neon-cli/`.

With Node.js 22, run `npm run product:neon` to start the local app against hosted development data. `npm run product` still uses the embedded database unless `DATABASE_URL` is explicitly supplied. Localhost links work only on the same computer.

Run `npm run test:product:neon` for the actual API and DOM client integration suites against hosted PostgreSQL. Each suite creates a unique temporary schema and removes it afterward; it does not truncate or seed the app's public schema. Tests use a direct connection because Neon's transaction pool rejects the startup `search_path` parameter used for schema isolation. The application uses a pooled connection with TLS certificate verification.

Git pushes to `demo/titanium-sequoia-vercel` automatically deploy the public site and `/app`; `product/kelzi-web-app` retains the product work. On 1 December 2026, `DATABASE_URL`, `APP_ORIGIN` and `KELZI_ONBOARDING_KEY` were saved as protected Production secrets in Vercel. A Git push deployed them successfully; the production health endpoint returns HTTP 200 and database ordering. Preview credentials remain separate and are not configured by this production setup.

The TypeScript configuration rewrites relative `.ts` imports to their emitted JavaScript extensions. This is required for Vercel’s packaged function to start. The packaged function was built with the official `@vercel/node` builder and checked both without configuration (503 setup response) and against the hosted development database (200 health response).

## Verification

`npm run check`, `npm run typecheck:product`, `npm run test:backend`, `npm run build`.

The backend suite covers credentials, session expiry, tenant and guest isolation, menu changes, concurrent duplicate submissions, server prices, state transitions, manual payment audit records, table visit revocation, database restart and request-origin checks. A DOM-level client integration test creates an account, menu and table, then submits and retries an order after losing the response and follows it through service and manual payment. It uses the actual HTTP API; it is not a visual browser test.

## Before a public commercial launch

This is the first functional ordering release, not a claim of launch readiness. Outstanding work includes visual QA of the actual app (browser tooling was unavailable during implementation), email verification and password recovery, staff invitations and roles, production monitoring/backups/retention, custom menu photos, Paystack account/subaccount approval and real provider testing, and POS integration. Live card collection, refunds, tips and multi-guest bill splitting remain disabled. The prior payment sandbox is separate and must not be represented as production settlement.

Current validation (30 November 2026): 26 frontend tests and 40 backend/client integration tests pass locally, along with TypeScript checks and the static build. The 11 product API/service tests and the DOM client integration test also pass against hosted Neon PostgreSQL. Both branches' schemas initialize over pooled connections, and the running local app passes its health check using the pooled development connection. Hosted testing caught and fixed PostgreSQL's string timestamp handling in the order-time display. On 1 December 2026, the deployed production API passed health, restaurant registration and sign-in, menu/table creation, guest ordering, concurrent retry deduplication, kitchen stages, at-venue payment recording and guest receipt checks. The temporary QA tenant, orders and sessions were removed afterward. Visual app QA remains outstanding.

Payment integration validation (1 December 2026): 26 frontend tests and 50 backend/client tests pass locally. The 10 new payment tests and the DOM client test also pass against hosted Neon in isolated temporary schemas. TypeScript, the static build and the official Vercel function package check pass. Provider responses are fixtures; no Paystack sandbox transaction or restaurant bank settlement has been verified. Production must remain in the default `off` payment mode until account setup and real provider checks are complete.
