import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { PassThrough } from "node:stream";
import { one, type DB, type Row } from "../src/db.ts";
import { id } from "../src/domain.ts";
import { Product, migrateProduct } from "../src/product/service.ts";
import {
  Payments,
  PaystackCheckout,
  paymentsFromEnv,
  type PaymentGateway,
} from "../src/product/payments.ts";
import { createProductApp } from "../src/product/app.ts";
import { productTestDatabase } from "./product-db.ts";
const secret = "sk_test_fixture";
class Gateway implements PaymentGateway {
  mode: "test" | "live" = "live";
  calls: any[] = [];
  transactions = new Map<string, any>();
  failInitialize = false;
  async initialize(p: any) {
    this.calls.push(p);
    this.transactions.set(p.reference, {
      reference: p.reference,
      amount: p.amount,
      currency: "ZAR",
      status: "pending",
      domain: this.mode,
    });
    if (this.failInitialize) throw Error("Response lost");
    return "https://checkout.paystack.com/" + p.reference;
  }
  async verify(reference: string) {
    return this.transactions.get(reference);
  }
  authentic(raw: Buffer, h: { legacy?: string }) {
    return new PaystackCheckout("test", secret, "").authentic(raw, h);
  }
}
let db: DB,
  p: Product,
  owner: Row,
  other: Row,
  guest: Row,
  item: Row,
  table: Row,
  fixture: Awaited<ReturnType<typeof productTestDatabase>>;
before(async () => {
  fixture = await productTestDatabase();
  db = await fixture.open();
  await migrateProduct(db);
  p = new Product(db);
  owner = await p.owner(
    await p.register({
      venue: "Payment Kitchen",
      email: "payment-owner@example.test",
      password: "payment-fixture-password",
    }),
  );
  other = await p.owner(
    await p.register({
      venue: "Other Kitchen",
      email: "payment-other@example.test",
      password: "payment-fixture-password",
    }),
  );
  item = await p.menu(owner, {
    name: "House burger",
    category: "Food",
    price_cents: 14500,
  });
  table = await p.table(owner, { label: "12" });
  guest = await p.guest(await p.claim(table.code, ""));
});
after(async () => {
  await db?.close();
  await fixture?.cleanup();
});
async function order(served = true) {
  let o = await p.order(guest, id(), {
    visitId: guest.visit_id,
    lines: [{ itemId: item.id, quantity: 1, version: item.version }],
    note: "",
  });
  if (served)
    for (const action of ["PREPARING", "READY", "SERVED"])
      o = await p.updateOrder(owner, o.id, { action, version: o.version });
  return o;
}
function setup(mode: "test" | "live" = "live") {
  const gateway = new Gateway();
  gateway.mode = mode;
  return {
    gateway,
    payments: new Payments(db, "https://kelzi.example", gateway, {
      [owner.venue_id]: "ACCT_restaurant",
    }),
  };
}
const input = { email: "guest@example.test" };
test("payments default off, require a venue settlement route and refuse mismatched live keys", async () => {
  assert.equal(
    paymentsFromEnv(db, "https://kelzi.example", {}).availability(
      owner.venue_id,
    ).enabled,
    false,
  );
  assert.throws(
    () => new PaystackCheckout("test", "sk_live_wrong", ""),
    /mode/,
  );
  assert.throws(
    () =>
      paymentsFromEnv(db, "https://kelzi.example", {
        KELZI_PAYMENTS_MODE: "live",
        PAYSTACK_SECRET_KEY: "sk_live_fixture",
      }),
    /activation/,
  );
  const o = await order();
  await assert.rejects(
    () =>
      new Payments(db, "https://kelzi.example", new Gateway()).start(
        guest,
        o.id,
        input,
      ),
    /not connected/,
  );
});
test("checkout uses server price and authenticated guest; client prices and unserved orders are rejected", async () => {
  const { payments, gateway } = setup(),
    o = await order();
  await assert.rejects(() =>
    payments.start(guest, o.id, { ...input, amount: 1 }),
  );
  const stranger = await p.guest(await p.claim(table.code, ""));
  await assert.rejects(
    () => payments.start(stranger, o.id, input),
    /not found/,
  );
  await assert.rejects(
    async () => payments.start(guest, (await order(false)).id, input),
    /served/,
  );
  const result = await payments.start(guest, o.id, input);
  assert.equal(gateway.calls[0].amount, 14500);
  assert.equal(gateway.calls[0].subaccount, "ACCT_restaurant");
  assert.match(gateway.calls[0].callback, /\/app\?table=.*&payment=/);
  assert.equal(result.mode, "live");
  await assert.rejects(
    () => payments.checkOwner(other, result.id),
    /not found/,
  );
  await assert.rejects(() => payments.check(stranger, result.id), /not found/);
});
test("concurrent checkout requests create one provider reference and block manual payment", async () => {
  const { payments, gateway } = setup(),
    o = await order();
  const results = await Promise.allSettled(
    Array.from({ length: 4 }, () => payments.start(guest, o.id, input)),
  );
  const success = results.filter(
    (r): r is PromiseFulfilledResult<any> => r.status === "fulfilled",
  );
  assert.ok(success.length);
  assert.equal(gateway.calls.length, 1);
  assert.ok(success.every((r) => r.value.id === success[0].value.id));
  await assert.rejects(
    () => p.updateOrder(owner, o.id, { action: "PAID", version: o.version }),
    /online payment/,
  );
  const retry = await payments.start(guest, o.id, input);
  assert.equal(retry.id, success[0].value.id);
  assert.equal(gateway.calls.length, 1);
});
test("lost initialization response retains the same reference and never creates a second payable attempt", async () => {
  const { payments, gateway } = setup(),
    o = await order();
  gateway.failInitialize = true;
  await assert.rejects(
    () => payments.start(guest, o.id, input),
    /Response lost/,
  );
  gateway.failInitialize = false;
  const result = await payments.start(guest, o.id, input);
  assert.equal(gateway.calls[0].reference, gateway.calls[1].reference);
  assert.equal(
    (
      await one(
        db,
        "SELECT count(*)::int AS n FROM product_payments WHERE order_id=$1",
        [o.id],
      )
    ).n,
    1,
  );
  assert.equal(result.status, "READY");
});
test("only verified reference, amount, currency and mode can settle a payment", async () => {
  for (const changes of [
    { amount: 1 },
    { currency: "USD" },
    { domain: "test" },
    { reference: "foreign" },
  ]) {
    const { payments, gateway } = setup(),
      o = await order(),
      a = await payments.start(guest, o.id, input);
    Object.assign(
      gateway.transactions.get(a.reference),
      { status: "success" },
      changes,
    );
    assert.equal((await payments.check(guest, a.id)).status, "REVIEW");
    assert.equal(
      (await one(db, "SELECT paid_at FROM product_orders WHERE id=$1", [o.id]))
        .paid_at,
      null,
    );
    await assert.rejects(
      () => p.updateOrder(owner, o.id, { action: "PAID", version: o.version }),
      /online payment/,
    );
  }
});
test("verified live payment settles once and signed webhook replay cannot duplicate the audit event", async () => {
  const { payments, gateway } = setup(),
    o = await order(),
    a = await payments.start(guest, o.id, input);
  gateway.transactions.get(a.reference).status = "success";
  const raw = Buffer.from(
    JSON.stringify({
      event: "charge.success",
      data: { reference: a.reference },
    }),
  );
  const headers = {
    legacy: createHmac("sha512", secret).update(raw).digest("hex"),
  };
  await assert.rejects(
    () => payments.webhook(raw, { legacy: "bad" }),
    /Invalid/,
  );
  await Promise.all([
    payments.webhook(raw, headers),
    payments.webhook(raw, headers),
    payments.check(guest, a.id),
  ]);
  const saved = await one(db, "SELECT * FROM product_orders WHERE id=$1", [
    o.id,
  ]);
  assert.ok(saved.paid_at);
  assert.equal(saved.payment_method, "paystack");
  assert.equal(saved.version, o.version + 1);
  assert.equal(
    (
      await one(
        db,
        "SELECT count(*)::int AS n FROM product_events WHERE order_id=$1 AND action='PAYMENT_LIVE_SUCCEEDED'",
        [o.id],
      )
    ).n,
    1,
  );
});
test("test-mode confirmations never settle real orders and failed attempts do not fork another checkout", async () => {
  const { payments, gateway } = setup("test"),
    o = await order(),
    a = await payments.start(guest, o.id, input);
  gateway.transactions.get(a.reference).status = "success";
  assert.equal((await payments.check(guest, a.id)).status, "SUCCEEDED");
  assert.equal(
    (await one(db, "SELECT paid_at FROM product_orders WHERE id=$1", [o.id]))
      .paid_at,
    null,
  );
  await p.updateOrder(owner, o.id, { action: "PAID", version: o.version });
  const next = await order(),
    b = await payments.start(guest, next.id, input);
  gateway.transactions.get(b.reference).status = "failed";
  assert.equal((await payments.check(guest, b.id)).status, "FAILED");
  assert.equal((await payments.start(guest, next.id, input)).id, b.id);
  assert.equal(gateway.calls.length, 2);
  await p.updateOrder(owner, next.id, {
    action: "PAID",
    version: next.version,
  });
});
test("Paystack adapter uses ZAR, restaurant settlement and zero platform commission; rejects untrusted redirects", async () => {
  let sent: any;
  let bad = false;
  const request = (async (_url: any, opts: any) => {
    sent = JSON.parse(opts.body);
    return new Response(
      JSON.stringify({
        status: true,
        data: {
          authorization_url: bad
            ? "https://example.invalid/steal"
            : "https://checkout.paystack.com/valid",
          reference: sent.reference,
        },
      }),
      { status: 200 },
    );
  }) as typeof fetch;
  const gateway = new PaystackCheckout("test", secret, "", request);
  await gateway.initialize({
    reference: "kelzi-test",
    amount: 14500,
    email: input.email,
    subaccount: "ACCT_restaurant",
    callback: "https://kelzi.example/app",
  });
  assert.equal(sent.currency, "ZAR");
  assert.equal(sent.amount, "14500");
  assert.equal(sent.transaction_charge, 0);
  assert.equal(sent.bearer, "subaccount");
  assert.equal(sent.subaccount, "ACCT_restaurant");
  bad = true;
  await assert.rejects(
    () =>
      gateway.initialize({
        reference: "kelzi-test",
        amount: 14500,
        email: input.email,
        subaccount: "ACCT_restaurant",
        callback: "https://kelzi.example/app",
      }),
    /Unexpected/,
  );
});
test("modern webhook signatures enforce timestamp and do not fall back to legacy", () => {
  const gateway = new PaystackCheckout("test", secret, "whsec_fixture");
  const raw = Buffer.from('{ "event": "charge.success" }');
  const t = Math.floor(Date.now() / 1000);
  const signature = (ts: number) =>
    `t=${ts},v1=whk_test:${createHmac("sha512", "whsec_fixture")
      .update(ts + ".")
      .update(raw)
      .digest("hex")}`;
  assert.equal(gateway.authentic(raw, { modern: signature(t) }), true);
  assert.equal(gateway.authentic(raw, { modern: signature(t - 400) }), false);
  assert.equal(
    gateway.authentic(Buffer.from("{}"), { modern: signature(t) }),
    false,
  );
  assert.equal(
    gateway.authentic(raw, {
      legacy: createHmac("sha512", secret).update(raw).digest("hex"),
    }),
    false,
  );
});
test("webhook verifies exact raw bytes through a Vercel-style replayed body", async () => {
  const { payments, gateway } = setup(),
    o = await order(),
    a = await payments.start(guest, o.id, input);
  gateway.transactions.get(a.reference).status = "success";
  const app = createProductApp(p, {
    origin: "https://kelzi.example",
    local: true,
    payments,
  });
  const { createServer } = await import("node:http");
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = Buffer.concat(chunks),
        stream = new PassThrough();
      const originalOn = req.on.bind(req);
      req.read = stream.read.bind(stream);
      req.on = req.addListener = ((name: any, cb: any) =>
        name === "data" || name === "end"
          ? stream.on(name, cb)
          : originalOn(name, cb)) as any;
      (req as any).body = JSON.parse(body.toString());
      stream.end(body);
      app(req, res);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    const raw = `{ "event": "charge.success", "data": { "reference": "${a.reference}" } }`;
    const r = await fetch(
      "http://127.0.0.1:" +
        (server.address() as any).port +
        "/api/product?route=/payments/webhook",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-paystack-signature": createHmac("sha512", secret)
            .update(raw)
            .digest("hex"),
        },
        body: raw,
      },
    );
    assert.equal(r.status, 200);
    assert.ok(
      (await one(db, "SELECT paid_at FROM product_orders WHERE id=$1", [o.id]))
        .paid_at,
    );
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
});
