import { openDB } from "../db.ts";
import { Product, migrateProduct } from "./service.ts";
import { createProductApp } from "./app.ts";
import { paymentsFromEnv } from "./payments.ts";
const port = Number(process.env.PORT || 4326),
  host = process.env.HOST || "127.0.0.1";
const local =
  ["127.0.0.1", "localhost"].includes(host) &&
  process.env.NODE_ENV !== "production";
const origin = process.env.APP_ORIGIN || `http://127.0.0.1:${port}`;
if (!local && (!process.env.DATABASE_URL || !origin.startsWith("https:")))
  throw Error(
    "Set DATABASE_URL and an HTTPS APP_ORIGIN before exposing Kelzi.",
  );
const db = await openDB(
  process.env.DATABASE_URL || process.env.DATA_DIR || ".data/kelzi-product",
);
await migrateProduct(db);
const app = createProductApp(new Product(db), {
  origin,
  local,
  onboardingKey: process.env.KELZI_ONBOARDING_KEY,
  payments: paymentsFromEnv(db, origin),
});
const server = app.listen(port, host, () =>
  console.log(
    `Kelzi product: ${origin}/app\nOrdering persists in ${db.kind}. Payments are collected at the venue.`,
  ),
);
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () =>
    server.close(async () => {
      await db.close();
      process.exit(0);
    }),
  );
