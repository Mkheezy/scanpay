import { z } from "zod";
import { one, type DB, type Row } from "../db.ts";
import { id, AppError, requireThat } from "../domain.ts";
import { validSignature } from "../providers.ts";

export type PaymentMode = "test" | "live";
export interface PaymentGateway {
  mode: PaymentMode;
  initialize(input: {
    reference: string;
    amount: number;
    email: string;
    subaccount: string;
    callback: string;
  }): Promise<string>;
  verify(reference: string): Promise<{
    reference: string;
    amount: number;
    currency: string;
    status: string;
    domain: string;
  }>;
  authentic(
    raw: Buffer,
    headers: { modern?: string; legacy?: string },
  ): boolean;
}
export class PaystackCheckout implements PaymentGateway {
  constructor(
    public mode: PaymentMode,
    private secret: string,
    private webhookSecret: string,
    private request: typeof fetch = fetch,
  ) {
    requireThat(
      secret.startsWith(mode === "live" ? "sk_live_" : "sk_test_"),
      "PAYMENT_CONFIG",
      "Payment key does not match the configured mode.",
      503,
    );
  }
  private async call(path: string, body?: unknown) {
    try {
      const r = await this.request("https://api.paystack.co" + path, {
        method: body ? "POST" : "GET",
        headers: {
          Authorization: "Bearer " + this.secret,
          "Content-Type": "application/json",
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(10000),
        redirect: "error",
      });
      const result = z
        .object({ status: z.boolean(), data: z.unknown().optional() })
        .parse(await r.json());
      requireThat(
        r.ok && result.status,
        "PAYMENT_PROVIDER",
        "Payment could not be confirmed. Please check its status before trying again.",
        502,
      );
      return result.data;
    } catch {
      throw new AppError(
        502,
        "PAYMENT_PROVIDER",
        "Payment could not be confirmed. Please check its status before trying again.",
      );
    }
  }
  async initialize(p: {
    reference: string;
    amount: number;
    email: string;
    subaccount: string;
    callback: string;
  }) {
    const data = z
      .object({ authorization_url: z.url(), reference: z.string() })
      .parse(
        await this.call("/transaction/initialize", {
          email: p.email,
          amount: String(p.amount),
          currency: "ZAR",
          reference: p.reference,
          callback_url: p.callback,
          subaccount: p.subaccount,
          transaction_charge: 0,
          bearer: "subaccount",
        }),
      );
    const url = new URL(data.authorization_url);
    requireThat(
      url.protocol === "https:" &&
        url.hostname === "checkout.paystack.com" &&
        !url.username &&
        !url.password &&
        data.reference === p.reference,
      "PAYMENT_PROVIDER",
      "Unexpected checkout response.",
      502,
    );
    return data.authorization_url;
  }
  async verify(reference: string) {
    return z
      .object({
        reference: z.string(),
        amount: z.number().int().nonnegative(),
        currency: z.string(),
        status: z.string(),
        domain: z.string(),
      })
      .parse(
        await this.call("/transaction/verify/" + encodeURIComponent(reference)),
      );
  }
  authentic(raw: Buffer, headers: { modern?: string; legacy?: string }) {
    // A configured signing secret never falls back to the weaker legacy header.
    return this.webhookSecret
      ? validSignature(raw, headers.modern, this.webhookSecret, "timestamped")
      : validSignature(raw, headers.legacy, this.secret, "legacy");
  }
}
export function paymentsFromEnv(
  db: DB,
  origin: string,
  env: NodeJS.ProcessEnv = process.env,
) {
  const mode = env.KELZI_PAYMENTS_MODE || "off";
  if (mode === "off") return new Payments(db, origin);
  requireThat(
    mode === "test" || mode === "live",
    "PAYMENT_CONFIG",
    "Unknown payment mode.",
    503,
  );
  const subaccounts = z
    .record(z.string().uuid(), z.string().regex(/^ACCT_[a-zA-Z0-9]+$/))
    .parse(JSON.parse(env.PAYSTACK_VENUE_SUBACCOUNTS || "{}"));
  requireThat(
    mode !== "live" || env.KELZI_LIVE_PAYMENTS_APPROVED === "true",
    "PAYMENT_CONFIG",
    "Live payments require explicit activation.",
    503,
  );
  const gateway = new PaystackCheckout(
    mode,
    env.PAYSTACK_SECRET_KEY || "",
    env.PAYSTACK_WEBHOOK_SECRET || "",
  );
  return new Payments(db, origin, gateway, subaccounts);
}
const summary = (p: Row) => ({
  id: p.id,
  orderId: p.order_id,
  reference: p.reference,
  status: p.status,
  mode: p.mode,
  amount: p.amount_cents,
  currency: p.currency,
  checkoutUrl: p.status === "READY" ? p.checkout_url : null,
});
export class Payments {
  constructor(
    private db: DB,
    private origin: string,
    private gateway?: PaymentGateway,
    private subaccounts: Record<string, string> = {},
  ) {}
  get mode() {
    return this.gateway?.mode || "off";
  }
  availability(venueId: string) {
    return {
      enabled: !!this.gateway && !!this.subaccounts[venueId],
      mode:
        this.gateway && this.subaccounts[venueId] ? this.gateway.mode : "off",
      provider: "paystack",
    };
  }
  async attach(orders: Row[]) {
    if (!orders.length) return orders;
    const { rows } = await this.db.query(
      "SELECT DISTINCT ON(order_id) * FROM product_payments WHERE order_id=ANY($1::text[]) ORDER BY order_id,created_at DESC,id DESC",
      [orders.map((o) => o.id)],
    );
    return orders.map((o) => ({
      ...o,
      payment: rows.find((p) => p.order_id === o.id)
        ? summary(rows.find((p) => p.order_id === o.id)!)
        : null,
    }));
  }
  async start(guest: Row, orderId: string, input: unknown) {
    const { email } = z
      .object({ email: z.email().max(254) })
      .strict()
      .parse(input);
    const availability = this.availability(guest.venue_id);
    requireThat(
      availability.enabled,
      "PAYMENTS_UNAVAILABLE",
      "Online payments are not connected for this restaurant. Please pay your server.",
      503,
    );
    const now = Date.now();
    const attempt: Row = await this.db.tx(async (q) => {
      const order = await one(
        q,
        "SELECT * FROM product_orders WHERE id=$1 AND guest_hash=$2 AND venue_id=$3 AND visit_id=$4 FOR UPDATE",
        [orderId, guest.token_hash, guest.venue_id, guest.visit_id],
      );
      requireThat(order, "NOT_FOUND", "Order not found.", 404);
      requireThat(
        order.status === "SERVED" && !order.paid_at,
        "NOT_PAYABLE",
        "Only served, unpaid orders can be paid.",
        409,
      );
      let p = await one(
        q,
        "SELECT * FROM product_payments WHERE order_id=$1 ORDER BY created_at DESC LIMIT 1",
        [order.id],
      );
      if (p && p.status !== "INITIALIZING") return { ...p, initialize: false };
      if (p) {
        requireThat(
          p.mode === this.gateway!.mode &&
            p.subaccount === this.subaccounts[guest.venue_id],
          "PAYMENT_REVIEW",
          "An earlier payment needs review before another checkout can begin.",
          409,
        );
        requireThat(
          Number(p.init_locked_until) <= now,
          "PAYMENT_PENDING",
          "Checkout is being prepared. Check again shortly.",
          409,
        );
        await q.query(
          "UPDATE product_payments SET init_locked_until=$1 WHERE id=$2",
          [now + 45000, p.id],
        );
      } else {
        const paymentId = id();
        p = await one(
          q,
          "INSERT INTO product_payments(id,order_id,venue_id,guest_hash,reference,mode,subaccount,amount_cents,status,init_locked_until,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'INITIALIZING',$9,$10,$10) RETURNING *",
          [
            paymentId,
            order.id,
            guest.venue_id,
            guest.token_hash,
            "kelzi-" + paymentId,
            this.gateway!.mode,
            this.subaccounts[guest.venue_id],
            order.total_cents,
            now + 45000,
            now,
          ],
        );
      }
      return { ...p, initialize: true };
    });
    if (!attempt.initialize) return summary(attempt);
    try {
      const url = await this.gateway!.initialize({
        reference: attempt.reference,
        amount: attempt.amount_cents,
        email,
        subaccount: attempt.subaccount,
        callback:
          this.origin +
          "/app?table=" +
          encodeURIComponent(guest.code) +
          "&payment=" +
          attempt.id,
      });
      const p = await one(
        this.db,
        "UPDATE product_payments SET checkout_url=$1,status='READY',init_locked_until=0,updated_at=$2 WHERE id=$3 AND status='INITIALIZING' RETURNING *",
        [url, Date.now(), attempt.id],
      );
      return summary(
        p ||
          (await one(this.db, "SELECT * FROM product_payments WHERE id=$1", [
            attempt.id,
          ]))!,
      );
    } catch (e) {
      // An uncertain provider response is not a failed charge. Preserve its reference.
      await this.db.query(
        "UPDATE product_payments SET init_locked_until=0,updated_at=$1 WHERE id=$2",
        [Date.now(), attempt.id],
      );
      throw e;
    }
  }
  async check(guest: Row, paymentId: string) {
    const p = await one(
      this.db,
      "SELECT * FROM product_payments WHERE id=$1 AND guest_hash=$2 AND venue_id=$3",
      [paymentId, guest.token_hash, guest.venue_id],
    );
    requireThat(p, "NOT_FOUND", "Payment not found.", 404);
    return this.reconcile(p);
  }
  async checkOwner(owner: Row, paymentId: string) {
    const p = await one(
      this.db,
      "SELECT * FROM product_payments WHERE id=$1 AND venue_id=$2",
      [paymentId, owner.venue_id],
    );
    requireThat(p, "NOT_FOUND", "Payment not found.", 404);
    return this.reconcile(p);
  }
  private async reconcile(attempt: Row) {
    if (["SUCCEEDED", "REVIEW"].includes(attempt.status))
      return summary(attempt);
    requireThat(
      this.gateway && this.gateway.mode === attempt.mode,
      "PAYMENT_REVIEW",
      "This payment needs provider review.",
      503,
    );
    const verified = await this.gateway.verify(attempt.reference);
    const matches =
      verified.reference === attempt.reference &&
      verified.amount === attempt.amount_cents &&
      verified.currency === "ZAR" &&
      verified.domain === attempt.mode;
    return this.db.tx(async (q) => {
      // All payment and manual-payment mutations take the order lock first.
      const order = await one(
        q,
        "SELECT * FROM product_orders WHERE id=$1 FOR UPDATE",
        [attempt.order_id],
      );
      const p = await one(
        q,
        "SELECT * FROM product_payments WHERE id=$1 FOR UPDATE",
        [attempt.id],
      );
      if (["SUCCEEDED", "REVIEW"].includes(p.status)) return summary(p);
      let state = p.status;
      if (!matches) state = "REVIEW";
      else if (verified.status === "success")
        state =
          order.paid_at ||
          order.status !== "SERVED" ||
          order.total_cents !== p.amount_cents
            ? "REVIEW"
            : "SUCCEEDED";
      else if (verified.status === "failed") state = "FAILED";
      if (state === p.status) return summary(p);
      // Test confirmations never settle a real restaurant order.
      if (state === "SUCCEEDED" && p.mode === "live")
        await q.query(
          "UPDATE product_orders SET paid_at=$1,payment_method='paystack',version=version+1,updated_at=$1 WHERE id=$2",
          [Date.now(), order.id],
        );
      const updated = await one(
        q,
        "UPDATE product_payments SET status=$1,confirmed_at=$2,updated_at=$3 WHERE id=$4 RETURNING *",
        [state, state === "SUCCEEDED" ? Date.now() : null, Date.now(), p.id],
      );
      await q.query(
        "INSERT INTO product_events(id,venue_id,order_id,actor,action,created_at) VALUES($1,$2,$3,'paystack',$4,$5)",
        [
          id(),
          p.venue_id,
          p.order_id,
          `PAYMENT_${p.mode.toUpperCase()}_${state}`,
          Date.now(),
        ],
      );
      return summary(updated!);
    });
  }
  async webhook(raw: Buffer, headers: { modern?: string; legacy?: string }) {
    requireThat(
      this.gateway,
      "PAYMENTS_UNAVAILABLE",
      "Payments are not configured.",
      503,
    );
    requireThat(
      this.gateway.authentic(raw, headers),
      "INVALID_SIGNATURE",
      "Invalid payment notification.",
      401,
    );
    let event;
    try {
      event = z
        .object({
          event: z.string(),
          data: z.unknown(),
        })
        .parse(JSON.parse(raw.toString("utf8")));
    } catch {
      throw new AppError(400, "INVALID_EVENT", "Invalid payment notification.");
    }
    if (event.event !== "charge.success") return { received: true };
    const data = z.object({ reference: z.string().max(200) }).parse(event.data);
    const p = await one(
      this.db,
      "SELECT * FROM product_payments WHERE reference=$1",
      [data.reference],
    );
    if (p) await this.reconcile(p);
    return { received: true };
  }
}
