# Kelzi payments

The first payment integration uses Paystack hosted checkout. A guest pays one served order in full. The checkout amount is calculated from the saved order, in integer ZAR cents; the browser cannot set the amount, bank destination, fee or currency. Card details go to Paystack, not Kelzi.

Each approved restaurant maps to its own Paystack subaccount. Checkout explicitly sends that subaccount, sets Kelzi's transaction charge to zero, and assigns Paystack's processing fee to the restaurant subaccount. No platform commission has been introduced. An unmapped restaurant cannot open checkout; there is no fallback that sends its takings to Groundwork's main account.

## Current activation status

The integration is implemented but **online payments are off**. No Paystack merchant account or API credentials have been supplied, and no external provider payment has been performed. Ordering and payment collection at the venue continue to work. Tests use an injected provider fixture, not evidence of a successful Paystack sandbox transaction.

An authorized Groundwork representative must create and verify the South African Paystack business account, agree the marketplace/subaccount arrangement with Paystack, and onboard each restaurant's verified settlement account. Confirm the receiving account, processing-fee bearer and any agreed commercial terms before enabling real charges. Do not put API keys or bank details in Git or chat.

## Configuration

Keep Preview/test and Production/live credentials and restaurant subaccounts separate. Set these as protected runtime variables in Vercel and deploy through the connected Git branch:

- `KELZI_PAYMENTS_MODE`: `off` (default), `test`, or `live`.
- `PAYSTACK_SECRET_KEY`: a key matching the selected mode (`sk_test_` or `sk_live_`).
- `PAYSTACK_WEBHOOK_SECRET`: the mode's `whsec_` signing secret when enabled in Paystack. With this configured, only the timestamped `paystack-signature` is accepted. Without it, the documented legacy `x-paystack-signature` is checked against the API secret. There is no automatic downgrade from modern to legacy validation.
- `PAYSTACK_VENUE_SUBACCOUNTS`: JSON mapping approved Kelzi venue UUIDs to `ACCT_…` restaurant subaccount codes. These are operator-managed; restaurants and guests cannot alter the destination through a public endpoint. Test mode must map only disposable test restaurants.
- `KELZI_LIVE_PAYMENTS_APPROVED=true`: an additional explicit gate for live mode, after provider/account/settlement checks. Without it a live configuration is rejected.

Register this webhook in the correct Paystack environment, subscribing to `charge.success`:

`https://www.kelzi.co.za/api/product?route=/payments/webhook`

Checkout supplies its own return URL at `/app?table=…&payment=…`. A return URL is never proof of payment. On return, Kelzi verifies the saved reference with Paystack; it checks the full amount, currency, mode, reference and order state. A signed notification also triggers provider verification. Payment is persisted transactionally before acknowledging a webhook, so a provider outage causes a retry instead of losing the notification. There is no fire-and-forget work after a serverless response.

## Payment behavior

- A persistent ledger keeps a single checkout reference per order. Concurrent clicks and uncertain initialization responses reuse that reference. An uncertain response remains pending, not falsely failed or paid.
- Pending/review payments block staff from recording another payment at the venue. The staff queue and guest receipt both offer a status check.
- Successful live verification records `payment_method=paystack`, settles the order once and writes an audit event. Repeated or concurrent notifications cannot apply payment twice.
- Test confirmations are labelled as tests and never set an order's `paid_at`. No fake success path is available to public clients.
- A confirmed failed attempt does not create a new checkout reference. Staff can collect at the venue after failure is verified. Unknown or review states require provider review before collecting again; they are not cleared on a timer.
- Guest checks require the original authenticated table guest; staff checks are scoped to the restaurant. A copied callback reference cannot claim or settle somebody else's order.
- Notifications use the original request bytes, including Vercel's replayed stream. JSON reserialization is not used for signature verification. Timestamped signatures have a five-minute tolerance; legacy signatures rely on verification and idempotent processing.

## Verification and rollout

Run `npm run check`, `npm run typecheck:product`, `npm run test:backend`, and `npm run build`. The product payment suite tests price tampering, tenant/guest isolation, concurrency, lost responses, manual-payment conflicts, amount/currency/mode/reference mismatch, signed notification replay, test/live separation, trusted checkout URLs and Vercel-style raw-body replay. The DOM client test opens checkout, returns with an untrusted callback reference, verifies a pending response, then confirms a test payment without settling the order.

On 1 December 2026, all 50 backend/client tests and 26 frontend tests passed locally. The 10 payment tests and DOM client test also passed against hosted Neon PostgreSQL using temporary schemas. The official Vercel Node.js builder packaged and loaded the function successfully.

Use a direct development PostgreSQL connection in `KELZI_TEST_DATABASE_URL` to run `backend/tests/product-payments.test.ts` and the client integration test in isolated schemas. Next, validate a real Paystack test checkout and dashboard webhook, then a controlled live payment and settlement with the restaurant's approval. Do not infer provider or settlement approval from fixture tests.

Refund initiation, automatic refund/dispute reconciliation, tips, multi-guest bill splitting, saved cards and POS settlement posting are not included in this release. Refunds/disputes require provider-dashboard handling and manual reconciliation; they must be resolved before a wider commercial rollout.

References: [Paystack transactions API](https://paystack.com/docs/api/transaction/), [webhook verification](https://paystack.com/docs/payments/webhooks/), [South African restaurant subaccount settlements](https://paystack.com/docs/v2/za/payments/split-payments/single-split).
