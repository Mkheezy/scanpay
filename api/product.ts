import { openDB } from "../backend/src/db.ts";
import { Product, migrateProduct } from "../backend/src/product/service.ts";
import { createProductApp } from "../backend/src/product/app.ts";
import { paymentsFromEnv } from "../backend/src/product/payments.ts";
let ready: Promise<ReturnType<typeof createProductApp>> | undefined;
export default async function handler(req: any, res: any) {
  const origin =
    process.env.VERCEL_ENV === "preview" && process.env.VERCEL_URL
      ? "https://" + process.env.VERCEL_URL
      : process.env.APP_ORIGIN;
  if (
    !process.env.DATABASE_URL?.startsWith("postgres") ||
    !origin?.startsWith("https://")
  ) {
    res.statusCode = 503;
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        code: "SETUP_REQUIRED",
        message:
          "The Kelzi application is awaiting its database connection. Please contact Groundwork.",
      }),
    );
    return;
  }
  try {
    if (!ready)
      ready = (async () => {
        const db = await openDB(process.env.DATABASE_URL);
        try {
          await migrateProduct(db);
          return createProductApp(new Product(db), {
            origin,
            onboardingKey: process.env.KELZI_ONBOARDING_KEY,
            payments: paymentsFromEnv(db, origin),
          });
        } catch (e) {
          await db.close();
          throw e;
        }
      })().catch((e) => {
        ready = undefined;
        throw e;
      });
    const app = await ready;
    return app(req, res);
  } catch {
    res.statusCode = 503;
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        message: "Kelzi is temporarily unavailable. Please try again.",
      }),
    );
  }
}
