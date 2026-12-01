import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { one, type DB, type Row } from "../src/db.ts";
import { productTestDatabase } from "./product-db.ts";
import { Product, migrateProduct } from "../src/product/service.ts";
import { createProductApp } from "../src/product/app.ts";
import { id, token, hash } from "../src/domain.ts";
let db: DB,
  p: Product,
  server: Server,
  origin: string,
  fixture: Awaited<ReturnType<typeof productTestDatabase>>,
  owner: Row,
  other: Row,
  guest: Row,
  item: Row,
  table: Row,
  ownerRaw: string,
  guestRaw: string;
before(async () => {
  fixture = await productTestDatabase();
  db = await fixture.open();
  await migrateProduct(db);
  p = new Product(db);
  ownerRaw = await p.register({
    venue: "Test Kitchen",
    email: "owner@example.test",
    password: "private-fixture-password",
  });
  owner = await p.owner(ownerRaw);
  other = await p.owner(
    await p.register({
      venue: "Other Restaurant",
      email: "other@example.test",
      password: "private-fixture-password",
    }),
  );
  item = await p.menu(owner, {
    name: "House burger",
    category: "Food",
    price_cents: 14500,
  });
  table = await p.table(owner, { label: "12" });
  guestRaw = await p.claim(table.code, "");
  guest = await p.guest(guestRaw);
  const app = createProductApp(p, { origin: "http://localhost", local: true });
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", r));
  origin = "http://127.0.0.1:" + (server.address() as any).port;
});
after(async () => {
  if (server) await new Promise<void>((r) => server.close(() => r()));
  if (db) await db.close();
  if (fixture) await fixture.cleanup();
});
const body = () => ({
  visitId: guest.visit_id,
  lines: [{ itemId: item.id, quantity: 2, version: item.version }],
  note: "No onions",
});
async function api(
  route: string,
  method = "GET",
  raw = "",
  payload?: unknown,
  headers: Record<string, string> = {},
) {
  const r = await fetch(
    origin + "/api/product?route=" + encodeURIComponent(route),
    {
      method,
      headers: {
        "Content-Type": "application/json",
        "X-Kelzi": "1",
        "X-Kelzi-Table": table.code,
        Cookie: raw,
        ...headers,
      },
      ...(payload ? { body: JSON.stringify(payload) } : {}),
    },
  );
  return {
    status: r.status,
    body: (await r.json()) as any,
    headers: r.headers,
  };
}
test("clean app route serves the app and legacy QR URLs keep their table code", async () => {
  const page = await fetch(origin + "/app?table=" + table.code);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /product-app\.js/);
  for (const path of ["/app.html", "/app/"]) {
    const response = await fetch(origin + path + "?table=" + table.code, {
      redirect: "manual",
    });
    assert.equal(response.status, 308);
    assert.equal(response.headers.get("location"), "/app?table=" + table.code);
  }
  for (const asset of ["/app.css", "/product-app.js", "/assets/kelzi.svg"]) {
    assert.equal((await fetch(origin + asset)).status, 200);
  }
});
test("credentials are hashed, login works, logout revokes the session", async () => {
  const u = await one(db, "SELECT * FROM product_users WHERE id=$1", [
    owner.id,
  ]);
  assert.notEqual(u.password_hash, "private-fixture-password");
  assert.match(u.password_hash, /^[a-f0-9]{32}:[a-f0-9]{128}$/);
  await assert.rejects(
    () => p.login({ email: "owner@example.test", password: "incorrect" }),
    /incorrect/,
  );
  const raw = await p.login({
    email: "OWNER@example.test",
    password: "private-fixture-password",
  });
  assert.equal((await p.owner(raw)).venue_id, owner.venue_id);
  await p.logout(raw);
  await assert.rejects(() => p.owner(raw), /sign in/);
  const r = await api("/auth/login", "POST", "", {
    email: "owner@example.test",
    password: "private-fixture-password",
  });
  assert.equal(r.status, 200);
  assert.match(r.headers.get("set-cookie")!, /HttpOnly/);
  assert.match(r.headers.get("set-cookie")!, /SameSite=Strict/);
});
test("owner and guest access is isolated, including QR exports", async () => {
  assert.equal((await api("/merchant")).status, 401);
  assert.equal(
    (
      await api(
        "/merchant",
        "GET",
        "kelzi_guest_" + hash(table.code).slice(0, 16) + "=" + guestRaw,
      )
    ).status,
    401,
  );
  const stranger = await p.claim(table.code, "");
  assert.equal((await p.guestView(await p.guest(stranger))).orders.length, 0);
  assert.equal((await p.dashboard(other)).menu.length, 0);
  assert.equal((await p.dashboard(other)).tables.length, 0);
  await assert.rejects(
    () =>
      p.menu(
        other,
        {
          name: "Hijack",
          category: "Food",
          price_cents: 1,
          version: item.version,
        },
        item.id,
      ),
    /changed/,
  );
  await assert.rejects(() => p.closeVisit(other, table.id), /not found/);
});
test("concurrent duplicate orders create one durable ticket at server prices", async () => {
  const key = id(),
    responses = await Promise.all(
      Array.from({ length: 6 }, () => p.order(guest, key, body())),
    );
  assert.ok(responses.every((r) => r.id === responses[0].id));
  assert.equal(responses[0].total_cents, 29000);
  assert.equal(responses[0].status, "RECEIVED");
  assert.equal(responses[0].paid_at, null);
  assert.equal(
    (
      await one(
        db,
        "SELECT count(*)::integer AS count FROM product_orders WHERE idempotency_key=$1",
        [key],
      )
    ).count,
    1,
  );
  await assert.rejects(
    () => p.order(guest, key, { ...body(), note: "Changed" }),
    /submission changed/,
  );
  await assert.rejects(() =>
    p.order(guest, id(), { ...body(), total_cents: 1 }),
  );
  const stranger = await p.guest(await p.claim(table.code, ""));
  assert.equal((await p.guestView(stranger)).orders.length, 0);
  await assert.rejects(
    () =>
      p.updateOrder(other, responses[0].id, {
        action: "PREPARING",
        version: 1,
      }),
    /not found/,
  );
});
test("menu changes and sold out items force explicit guest review", async () => {
  const changed = await p.menu(
    owner,
    {
      name: "House burger",
      category: "Food",
      price_cents: 15500,
      version: item.version,
    },
    item.id,
  );
  await assert.rejects(() => p.order(guest, id(), body()), /menu changed/);
  await assert.rejects(
    () =>
      p.menu(
        owner,
        {
          name: "House burger",
          category: "Food",
          price_cents: 1,
          version: item.version,
        },
        item.id,
      ),
    /changed/,
  );
  item = await p.menu(
    owner,
    {
      name: "House burger",
      category: "Food",
      price_cents: 14500,
      available: false,
      version: changed.version,
    },
    item.id,
  );
  await assert.rejects(() => p.order(guest, id(), body()), /menu changed/);
  item = await p.menu(
    owner,
    {
      name: "House burger",
      category: "Food",
      price_cents: 14500,
      available: true,
      version: item.version,
    },
    item.id,
  );
});
test("state transitions reject stale changes and payment cannot be recorded before service", async () => {
  let order = await p.order(guest, id(), body());
  await assert.rejects(
    () =>
      p.updateOrder(owner, order.id, {
        action: "PAID",
        version: order.version,
      }),
    /served/,
  );
  await assert.rejects(
    () =>
      p.updateOrder(owner, order.id, {
        action: "READY",
        version: order.version,
      }),
    /cannot move/,
  );
  for (const action of ["PREPARING", "READY", "SERVED"]) {
    const old = order;
    order = await p.updateOrder(owner, order.id, {
      action,
      version: order.version,
    });
    await assert.rejects(
      () => p.updateOrder(owner, old.id, { action, version: old.version }),
      /changed/,
    );
  }
  order = await p.updateOrder(owner, order.id, {
    action: "PAID",
    version: order.version,
  });
  assert.ok(order.paid_at);
  await assert.rejects(
    () =>
      p.updateOrder(owner, order.id, {
        action: "PAID",
        version: order.version,
      }),
    /served/,
  );
  const event = await one(
    db,
    "SELECT * FROM product_events WHERE order_id=$1 AND action='PAYMENT_RECORDED_AT_VENUE'",
    [order.id],
  );
  assert.equal(event.actor, owner.id);
});
test("cancellation needs a reason and prevents service/payment changes", async () => {
  let order = await p.order(guest, id(), body());
  await assert.rejects(
    () => p.updateOrder(owner, order.id, { action: "CANCELLED", version: 1 }),
    /cannot move/,
  );
  order = await p.updateOrder(owner, order.id, {
    action: "CANCELLED",
    version: 1,
    reason: "Kitchen unavailable",
  });
  assert.equal(order.cancel_reason, "Kitchen unavailable");
  await assert.rejects(
    () =>
      p.updateOrder(owner, order.id, {
        action: "PREPARING",
        version: order.version,
      }),
    /cannot move/,
  );
});
test("new visit is blocked by outstanding orders and revokes previous guest access", async () => {
  await assert.rejects(
    () => p.closeVisit(owner, table.id),
    /settle all orders/,
  );
  const open = (await p.dashboard(owner)).orders.filter(
    (o) => o.status === "RECEIVED",
  );
  for (const o of open)
    await p.updateOrder(owner, o.id, {
      action: "CANCELLED",
      version: o.version,
      reason: "Test completed",
    });
  await p.closeVisit(owner, table.id);
  await assert.rejects(() => p.guest(guestRaw), /scan/i);
  guestRaw = await p.claim(table.code, guestRaw);
  guest = await p.guest(guestRaw);
  assert.equal((await p.guestView(guest)).orders.length, 0);
});
test("HTTP rejects cross-origin mutations, invalid totals and unauthorised staff changes", async () => {
  const r = await api(
    "/tables",
    "POST",
    "kelzi_owner=" + ownerRaw,
    { label: "13" },
    { Origin: "https://untrusted.example" },
  );
  assert.equal(r.status, 403);
  assert.equal(
    (
      await api(
        "/guest/orders",
        "POST",
        "kelzi_guest_" + hash(table.code).slice(0, 16) + "=" + guestRaw,
        { ...body(), total_cents: 1 },
        { "Idempotency-Key": id() },
      )
    ).status,
    400,
  );
  const placed = await api(
    "/guest/orders",
    "POST",
    "kelzi_guest_" + hash(table.code).slice(0, 16) + "=" + guestRaw,
    body(),
    { "Idempotency-Key": id() },
  );
  assert.equal(placed.status, 201);
  assert.equal(placed.body.total_cents, 29000);
  assert.equal(
    (
      await api(
        "/orders/" + placed.body.id,
        "POST",
        "kelzi_guest_" + hash(table.code).slice(0, 16) + "=" + guestRaw,
        { action: "PREPARING", version: 1 },
      )
    ).status,
    401,
  );
});
test("persistent database retains accounts, menus and orders after a restart", async () => {
  const before = (await p.dashboard(owner)).orders.map((o) => o.id);
  await new Promise<void>((r) => server.close(() => r()));
  await db.close();
  db = await fixture.open();
  await migrateProduct(db);
  p = new Product(db);
  server = createProductApp(p, {
    origin: "http://localhost",
    local: true,
  }).listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", r));
  origin = "http://127.0.0.1:" + (server.address() as any).port;
  const after = await p.dashboard(await p.owner(ownerRaw));
  assert.deepEqual(
    after.orders.map((o) => o.id),
    before,
  );
  assert.equal(after.menu[0].name, "House burger");
});
test("session expiration and persistent attempt limits are enforced", async () => {
  const expired = token();
  await db.query(
    "INSERT INTO product_sessions(token_hash,user_id,expires_at) VALUES($1,$2,$3)",
    [hash(expired), owner.id, Date.now() - 1],
  );
  await assert.rejects(() => p.owner(expired), /sign in/);
  await p.limit("test-limit", 1);
  await assert.rejects(() => p.limit("test-limit", 1), /Too many attempts/);
});

test("two table tabs keep separate guest cookies and cannot submit to the wrong table or visit", async () => {
  const second = await p.table(owner, { label: "Patio" });
  const claim = await api("/guest/claim", "POST", "", { code: second.code });
  const secondCookie = claim.headers.get("set-cookie")!.split(";")[0];
  assert.match(
    secondCookie,
    new RegExp("kelzi_guest_" + hash(second.code).slice(0, 16) + "="),
  );
  const firstCookie =
    "kelzi_guest_" + hash(table.code).slice(0, 16) + "=" + guestRaw;
  const both = firstCookie + "; " + secondCookie;
  assert.equal(
    (
      await api("/guest", "GET", both, undefined, {
        "X-Kelzi-Table": table.code,
      })
    ).body.table,
    table.label,
  );
  assert.equal(
    (
      await api("/guest", "GET", both, undefined, {
        "X-Kelzi-Table": second.code,
      })
    ).body.table,
    "Patio",
  );
  assert.equal(
    (
      await api("/guest", "GET", firstCookie, undefined, {
        "X-Kelzi-Table": second.code,
      })
    ).status,
    401,
  );
  await assert.rejects(
    () => p.order(guest, id(), { ...body(), visitId: id() }),
    /previous table visit/,
  );
});
