# Kelzi product — first ordering release

The website explains Kelzi. The existing demo simulates the experience. The new application at `/app.html` saves restaurant accounts, menu items, table visits and guest orders in its own database tables. Its orders are not demo receipts or browser-only records.

## Working scope

- Restaurant owner registration (invitation code required on Vercel), password sign-in and session revocation.
- Create and edit menu items, prices, categories and availability. Three illustrative stock photos or a neutral placeholder; custom photo uploads are not implemented yet.
- Create tables, download printable SVG QR codes, and open the actual guest menu.
- Guests submit orders from a table's QR link. The server calculates prices and rejects changed or unavailable menu items.
- An idempotency key survives an uncertain submission in session storage. Retrying retrieves the same order instead of creating another ticket. There is no offline/simulated order fallback.
- Staff see their venue's queue and move orders through Received → Preparing → Ready → Served. Cancellation requires a reason. Stale edits are rejected.
- Staff explicitly record money already collected at the venue. This does not charge cards or verify external payment settlement. Live checkout and bill splitting are not part of this first release.
- A new table visit invalidates previous guest access and is blocked while orders are unresolved or unpaid.
- Each table has its own guest cookie, and order requests are bound to the table visit. Guest and owner cookies are separate, HttpOnly, SameSite Strict and secure on HTTPS. Passwords use salted scrypt; session tokens are stored as hashes. Orders and prices are tenant scoped. Audit events record order and manual payment actions.

## Local use

From the repository root:

```sh
npm ci
npm --prefix backend ci
npm run product
```

Open `http://127.0.0.1:4326/app.html`. Choose **Set up your restaurant**, create your own account, then add menu items and tables. Local onboarding does not require an invitation code. Default data lives in `backend/.data/kelzi-product` and persists across restarts. A test kitchen used for QA is stored separately under `backend/.data/kelzi-product-qa`; it is not provisioned for real accounts or deployed.

For a PostgreSQL instance, set `DATABASE_URL`. For remote use, run with HTTPS `APP_ORIGIN`, a PostgreSQL connection, and `NODE_ENV=production`. Localhost QR links are only reachable on the same computer; use a deployed HTTPS origin for guest phones.

## Vercel and Neon

The Vercel function is `api/product.ts`; the static site remains in `public/`. The function is reached through `/api/product?route=/…`, using the same HTTP contract as the local application. `.vercelignore` includes the product backend source and schema. The root package installs function dependencies; the function bundles `backend/src/product/schema.sql`.

1. Connect a Neon PostgreSQL database to this Vercel project. Prefer a pooled connection URL. Keep Preview and Production data separate.
2. Configure `DATABASE_URL`, `APP_ORIGIN` and a private `KELZI_ONBOARDING_KEY` in Vercel. `APP_ORIGIN` must be the deployed HTTPS host, e.g. `https://www.kelzi.co.za` after DNS works. Preview deployments use their Vercel-provided host.
3. Deploy branch `product/kelzi-web-app` as a preview first. The API fails closed with a setup message if PostgreSQL or the HTTPS origin is missing. It never silently uses an ephemeral database on Vercel.
4. The first database request creates the product tables transactionally, with an advisory lock for concurrent PostgreSQL cold starts. Confirm `/api/product?route=/health` returns database ordering.
5. Create a restaurant account with the private onboarding code, then run a real two-device QR/order/kitchen test before a venue pilot.

Reference: [Vercel Node.js runtime](https://vercel.com/docs/functions/runtimes/node-js) and [including files in functions](https://vercel.com/kb/guide/how-can-i-use-files-in-serverless-functions).

## Verification

`npm run check`, `npm run typecheck:product`, `npm run test:backend`, `npm run build`.

The backend suite covers credentials, session expiry, tenant and guest isolation, menu changes, concurrent duplicate submissions, server prices, state transitions, manual payment audit records, table visit revocation, database restart and request-origin checks. A DOM-level client integration test creates an account, menu and table, then submits and retries an order after losing the response and follows it through service and manual payment. It uses the actual HTTP API; it is not a visual browser test.

## Before a public commercial launch

This is the first functional ordering release, not a claim of launch readiness. Outstanding work includes visual QA of the actual app (browser tooling was unavailable during implementation), Neon/PostgreSQL deployment verification, email verification and password recovery, staff invitations and roles, production monitoring/backups/retention, custom menu photos, and payment-provider/POS integration and certification. Live cards, refunds, tips and split-payment collection remain disabled. The prior payment sandbox is separate and must not be represented as production settlement.

Current validation: 26 frontend tests plus 39 backend/client integration tests pass, along with product TypeScript checks and the static build. Visual app QA and hosted PostgreSQL verification remain outstanding.
