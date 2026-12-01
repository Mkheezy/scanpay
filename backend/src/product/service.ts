import { scrypt, randomBytes, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { one, type DB, type Row, type SQL } from "../db.ts";
import { id, token, hash, requireThat } from "../domain.ts";
const derive = promisify(scrypt);
const passwordSchema = z.string().min(12).max(128);
const menuSchema = z
  .object({
    name: z.string().trim().min(1).max(90),
    description: z.string().trim().max(250).default(""),
    category: z.string().trim().min(1).max(60),
    price_cents: z.number().int().min(1).max(1000000),
    image: z.enum(["", "burger", "salad", "water"]).default(""),
    available: z.boolean().default(true),
  })
  .strict();
const orderSchema = z
  .object({
    visitId: z.string().uuid(),
    lines: z
      .array(
        z
          .object({
            itemId: z.string().uuid(),
            quantity: z.number().int().min(1).max(20),
            version: z.number().int().positive(),
          })
          .strict(),
      )
      .min(1)
      .max(30),
    note: z.string().trim().max(300).default(""),
  })
  .strict();
export async function migrateProduct(db: DB) {
  const sql = await readFile(new URL("./schema.sql", import.meta.url), "utf8");
  await db.tx(async (q) => {
    if (db.kind === "PostgreSQL")
      await q.query("SELECT pg_advisory_xact_lock(4863912)");
    for (const s of sql
      .split(";")
      .map((x) => x.trim())
      .filter(Boolean))
      await q.query(s);
  });
}
async function passwordHash(password: string) {
  const salt = randomBytes(16).toString("hex");
  return (
    salt + ":" + ((await derive(password, salt, 64)) as Buffer).toString("hex")
  );
}
async function passwordMatches(password: string, encoded: string) {
  const [salt, key] = encoded.split(":");
  const computed = (await derive(password, salt, 64)) as Buffer;
  return timingSafeEqual(computed, Buffer.from(key, "hex"));
}
const dummyHash = "00000000000000000000000000000000:" + "00".repeat(64);
export class Product {
  constructor(public db: DB) {}
  async limit(key: string, max = 15, window = 300000) {
    const now = Date.now();
    const row = await one(
      this.db,
      `INSERT INTO product_rate_limits(key,count,reset_at) VALUES($1,1,$2)
  ON CONFLICT(key) DO UPDATE SET count=CASE WHEN product_rate_limits.reset_at < $3 THEN 1 ELSE product_rate_limits.count+1 END, reset_at=CASE WHEN product_rate_limits.reset_at < $3 THEN $2 ELSE product_rate_limits.reset_at END RETURNING count`,
      [hash(key), now + window, now],
    );
    requireThat(
      row.count <= max,
      "RATE_LIMIT",
      "Too many attempts. Please try again in a few minutes.",
      429,
    );
  }
  async register(input: unknown) {
    const v = z
      .object({
        venue: z.string().trim().min(2).max(100),
        email: z
          .email()
          .max(254)
          .transform((s) => s.toLowerCase()),
        password: passwordSchema,
      })
      .strict()
      .parse(input);
    const encoded = await passwordHash(v.password),
      venue = id(),
      user = id(),
      raw = token();
    try {
      await this.db.tx(async (q) => {
        await q.query(
          "INSERT INTO product_venues(id,name,created_at) VALUES($1,$2,$3)",
          [venue, v.venue, Date.now()],
        );
        await q.query(
          "INSERT INTO product_users(id,email,password_hash,venue_id,created_at) VALUES($1,$2,$3,$4,$5)",
          [user, v.email, encoded, venue, Date.now()],
        );
        await q.query(
          "INSERT INTO product_sessions(token_hash,user_id,expires_at) VALUES($1,$2,$3)",
          [hash(raw), user, Date.now() + 8 * 3600000],
        );
      });
    } catch (e: any) {
      if (e.code === "23505")
        requireThat(
          false,
          "ACCOUNT_EXISTS",
          "Unable to create this account. Try signing in.",
          409,
        );
      throw e;
    }
    return raw;
  }
  async login(input: unknown) {
    const v = z
      .object({
        email: z
          .email()
          .max(254)
          .transform((s) => s.toLowerCase()),
        password: z.string().min(1).max(128),
      })
      .strict()
      .parse(input);
    await this.limit("email:" + v.email);
    const u = await one(this.db, "SELECT * FROM product_users WHERE email=$1", [
      v.email,
    ]);
    const matches = await passwordMatches(
      v.password,
      u?.password_hash || dummyHash,
    );
    requireThat(
      u && matches,
      "LOGIN_FAILED",
      "Email or password is incorrect.",
      401,
    );
    const raw = token();
    await this.db.query(
      "INSERT INTO product_sessions(token_hash,user_id,expires_at) VALUES($1,$2,$3)",
      [hash(raw), u.id, Date.now() + 8 * 3600000],
    );
    return raw;
  }
  async owner(raw: string) {
    const u = await one(
      this.db,
      `SELECT u.id,u.email,u.venue_id,v.name AS venue_name FROM product_sessions s JOIN product_users u ON u.id=s.user_id JOIN product_venues v ON v.id=u.venue_id WHERE s.token_hash=$1 AND s.expires_at>$2`,
      [hash(raw), Date.now()],
    );
    requireThat(u, "SIGN_IN", "Please sign in to your restaurant.", 401);
    return u;
  }
  async logout(raw: string) {
    await this.db.query("DELETE FROM product_sessions WHERE token_hash=$1", [
      hash(raw),
    ]);
  }
  async menu(owner: Row, input: unknown, itemId?: string) {
    const { version, ...body } = z
      .object({ version: z.number().int().positive().optional() })
      .passthrough()
      .parse(input);
    const v = menuSchema.parse(body);
    if (itemId) {
      requireThat(
        version,
        "VERSION_REQUIRED",
        "Refresh the menu before editing.",
        400,
      );
      const row = await one(
        this.db,
        `UPDATE product_menu SET name=$1,description=$2,category=$3,price_cents=$4,image=$5,available=$6,version=version+1 WHERE id=$7 AND venue_id=$8 AND version=$9 RETURNING *`,
        [
          v.name,
          v.description,
          v.category,
          v.price_cents,
          v.image,
          v.available,
          itemId,
          owner.venue_id,
          version,
        ],
      );
      requireThat(
        row,
        "MENU_CHANGED",
        "This item changed. Refresh and try again.",
        409,
      );
      return row;
    }
    return one(
      this.db,
      "INSERT INTO product_menu(id,venue_id,name,description,category,price_cents,image,available) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *",
      [
        id(),
        owner.venue_id,
        v.name,
        v.description,
        v.category,
        v.price_cents,
        v.image,
        v.available,
      ],
    );
  }
  async table(owner: Row, input: unknown) {
    const v = z
      .object({ label: z.string().trim().min(1).max(30) })
      .strict()
      .parse(input);
    try {
      return await one(
        this.db,
        "INSERT INTO product_tables(id,venue_id,label,code,visit_id) VALUES($1,$2,$3,$4,$5) RETURNING *",
        [id(), owner.venue_id, v.label, token(), id()],
      );
    } catch (e: any) {
      if (e.code === "23505")
        requireThat(
          false,
          "TABLE_EXISTS",
          "This table label already exists.",
          409,
        );
      throw e;
    }
  }
  async dashboard(owner: Row) {
    const [menu, tables, orders] = await Promise.all([
      this.db.query(
        "SELECT * FROM product_menu WHERE venue_id=$1 ORDER BY category,name",
        [owner.venue_id],
      ),
      this.db.query(
        "SELECT * FROM product_tables WHERE venue_id=$1 ORDER BY label",
        [owner.venue_id],
      ),
      this.db.query(
        `SELECT o.*, t.label AS table_label FROM product_orders o JOIN product_tables t ON t.id=o.table_id WHERE o.venue_id=$1 AND ((o.paid_at IS NULL AND o.status<>'CANCELLED') OR o.id IN (SELECT id FROM product_orders WHERE venue_id=$1 ORDER BY created_at DESC LIMIT 100)) ORDER BY o.created_at DESC`,
        [owner.venue_id],
      ),
    ]);
    return {
      account: owner,
      menu: menu.rows,
      tables: tables.rows,
      orders: orders.rows,
    };
  }
  async claim(code: string, existing: string) {
    const t = await one(
      this.db,
      "SELECT * FROM product_tables WHERE code=$1 AND active=TRUE",
      [code],
    );
    requireThat(
      t,
      "TABLE_UNAVAILABLE",
      "This table is unavailable. Please ask your server.",
      404,
    );
    const g = await one(
      this.db,
      "SELECT * FROM product_guests WHERE token_hash=$1 AND table_id=$2 AND visit_id=$3 AND expires_at>$4",
      [hash(existing), t.id, t.visit_id, Date.now()],
    );
    if (g) return existing;
    const raw = token();
    await this.db.query(
      "INSERT INTO product_guests(token_hash,table_id,visit_id,expires_at) VALUES($1,$2,$3,$4)",
      [hash(raw), t.id, t.visit_id, Date.now() + 12 * 3600000],
    );
    return raw;
  }
  async guest(raw: string) {
    const g = await one(
      this.db,
      `SELECT g.*,t.venue_id,t.label,t.code,t.active,v.name AS venue_name FROM product_guests g JOIN product_tables t ON t.id=g.table_id JOIN product_venues v ON v.id=t.venue_id WHERE g.token_hash=$1 AND g.expires_at>$2 AND g.visit_id=t.visit_id AND t.active=TRUE`,
      [hash(raw), Date.now()],
    );
    requireThat(
      g,
      "SCAN_REQUIRED",
      "Please scan your table’s QR code again.",
      401,
    );
    return g;
  }
  async guestView(g: Row) {
    const menu = await this.db.query(
      "SELECT id,name,description,category,price_cents,image,version FROM product_menu WHERE venue_id=$1 AND available=TRUE ORDER BY category,name",
      [g.venue_id],
    );
    const orders = await this.db.query(
      "SELECT id,lines,note,total_cents,status,paid_at,payment_method,cancel_reason,created_at,version FROM product_orders WHERE guest_hash=$1 AND visit_id=$2 ORDER BY created_at DESC LIMIT 50",
      [g.token_hash, g.visit_id],
    );
    return {
      venue: g.venue_name,
      visitId: g.visit_id,
      table: g.label,
      menu: menu.rows,
      orders: orders.rows,
      paymentMode: "at-venue",
    };
  }
  async order(g: Row, key: string, input: unknown) {
    z.string().uuid().parse(key);
    const v = orderSchema.parse(input),
      fingerprint = hash(JSON.stringify(v));
    requireThat(
      v.visitId === g.visit_id,
      "VISIT_CHANGED",
      "This order belongs to a previous table visit. Please build a new order.",
      409,
    );
    requireThat(
      new Set(v.lines.map((l) => l.itemId)).size === v.lines.length,
      "DUPLICATE_ITEM",
      "Combine quantities for the same item.",
      400,
    );
    return this.db.tx(async (q) => {
      const t = await one(
        q,
        "SELECT * FROM product_tables WHERE id=$1 FOR UPDATE",
        [g.table_id],
      );
      const previous = await one(
        q,
        "SELECT * FROM product_orders WHERE guest_hash=$1 AND idempotency_key=$2",
        [g.token_hash, key],
      );
      if (previous) {
        requireThat(
          previous.request_hash === fingerprint,
          "ORDER_CHANGED",
          "This submission changed. Refresh your order.",
          409,
        );
        return previous;
      }
      requireThat(
        t.active && t.visit_id === g.visit_id,
        "VISIT_CLOSED",
        "This table visit has ended. Please scan again.",
        409,
      );
      const lines = [];
      let total = 0;
      for (const line of v.lines) {
        const item = await one(
          q,
          "SELECT * FROM product_menu WHERE id=$1 AND venue_id=$2 FOR SHARE",
          [line.itemId, g.venue_id],
        );
        requireThat(
          item?.available && item.version === line.version,
          "MENU_CHANGED",
          "The menu changed. Review the latest prices and availability before ordering.",
          409,
        );
        total += item.price_cents * line.quantity;
        lines.push({
          itemId: item.id,
          name: item.name,
          quantity: line.quantity,
          price_cents: item.price_cents,
        });
      }
      requireThat(
        total <= 10000000,
        "ORDER_LIMIT",
        "Please ask your server to help with this order.",
        400,
      );
      const order = await one(
        q,
        `INSERT INTO product_orders(id,venue_id,table_id,visit_id,guest_hash,idempotency_key,request_hash,lines,note,total_cents,status,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'RECEIVED',$11,$11) RETURNING *`,
        [
          id(),
          g.venue_id,
          g.table_id,
          g.visit_id,
          g.token_hash,
          key,
          fingerprint,
          JSON.stringify(lines),
          v.note,
          total,
          Date.now(),
        ],
      );
      await this.event(q, g.venue_id, order.id, "guest", "ORDER_PLACED");
      return order;
    });
  }
  async event(
    q: SQL,
    venue: string,
    order: string | null,
    actor: string,
    action: string,
  ) {
    await q.query(
      "INSERT INTO product_events(id,venue_id,order_id,actor,action,created_at) VALUES($1,$2,$3,$4,$5,$6)",
      [id(), venue, order, actor, action, Date.now()],
    );
  }
  async updateOrder(owner: Row, orderId: string, input: unknown) {
    const v = z
      .object({
        action: z.enum(["PREPARING", "READY", "SERVED", "CANCELLED", "PAID"]),
        version: z.number().int().positive(),
        reason: z.string().trim().min(3).max(200).optional(),
      })
      .strict()
      .parse(input);
    return this.db.tx(async (q) => {
      const o = await one(
        q,
        "SELECT * FROM product_orders WHERE id=$1 AND venue_id=$2 FOR UPDATE",
        [orderId, owner.venue_id],
      );
      requireThat(o, "NOT_FOUND", "Order not found.", 404);
      requireThat(
        o.version === v.version,
        "ORDER_CHANGED",
        "The order changed. Refresh before continuing.",
        409,
      );
      if (v.action === "PAID") {
        const pending = await one(
          q,
          "SELECT id FROM product_payments WHERE order_id=$1 AND status IN ('INITIALIZING','READY','REVIEW') LIMIT 1",
          [o.id],
        );
        requireThat(
          !pending,
          "PAYMENT_PENDING",
          "An online payment needs confirmation. Check it before collecting another payment.",
          409,
        );
        requireThat(
          o.status === "SERVED" && !o.paid_at,
          "NOT_PAYABLE",
          "Only served, unpaid orders can be recorded as paid.",
          409,
        );
        await q.query(
          "UPDATE product_orders SET paid_at=$1,payment_method='venue',updated_at=$1,version=version+1 WHERE id=$2",
          [Date.now(), o.id],
        );
      } else {
        const next: Record<string, string> = {
          RECEIVED: "PREPARING",
          PREPARING: "READY",
          READY: "SERVED",
        };
        requireThat(
          v.action === next[o.status] ||
            (v.action === "CANCELLED" &&
              ["RECEIVED", "PREPARING"].includes(o.status) &&
              v.reason &&
              !o.paid_at),
          "INVALID_TRANSITION",
          "This order cannot move to that state.",
          409,
        );
        await q.query(
          "UPDATE product_orders SET status=$1,cancel_reason=$2,updated_at=$3,version=version+1 WHERE id=$4",
          [v.action, v.reason || null, Date.now(), o.id],
        );
      }
      await this.event(
        q,
        owner.venue_id,
        o.id,
        owner.id,
        v.action === "PAID" ? "PAYMENT_RECORDED_AT_VENUE" : v.action,
      );
      return one(q, "SELECT * FROM product_orders WHERE id=$1", [o.id]);
    });
  }
  async closeVisit(owner: Row, tableId: string) {
    return this.db.tx(async (q) => {
      const t = await one(
        q,
        "SELECT * FROM product_tables WHERE id=$1 AND venue_id=$2 FOR UPDATE",
        [tableId, owner.venue_id],
      );
      requireThat(t, "NOT_FOUND", "Table not found.", 404);
      const open = await one(
        q,
        `SELECT count(*)::integer AS count FROM product_orders WHERE table_id=$1 AND visit_id=$2 AND status<>'CANCELLED' AND (status<>'SERVED' OR paid_at IS NULL)`,
        [t.id, t.visit_id],
      );
      requireThat(
        !open.count,
        "OPEN_ORDERS",
        "Serve and settle all orders before starting a new visit.",
        409,
      );
      await q.query("UPDATE product_tables SET visit_id=$1 WHERE id=$2", [
        id(),
        t.id,
      ]);
      await this.event(
        q,
        owner.venue_id,
        null,
        owner.id,
        "TABLE_VISIT_CLOSED:" + t.id,
      );
      return { ok: true };
    });
  }
}
