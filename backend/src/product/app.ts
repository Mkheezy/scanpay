import express from "express";
import QRCode from "qrcode";
import { z } from "zod";
import { fileURLToPath } from "node:url";
import { Product } from "./service.ts";
import { one } from "../db.ts";
import { AppError, requireThat, hash } from "../domain.ts";
import { Payments } from "./payments.ts";
export function createProductApp(
  product: Product,
  config: {
    origin: string;
    onboardingKey?: string;
    local?: boolean;
    payments?: Payments;
  },
) {
  const app = express();
  const payments = config.payments || new Payments(product.db, config.origin);
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    );
    // One serverless entry point; the same contract runs locally.
    if (req.path === "/api/product") {
      const route = String(req.query.route || "");
      if (!/^\/[a-zA-Z0-9/_-]+$/.test(route))
        return res.status(400).json({ message: "Unknown endpoint." });
      req.url = "/product" + route;
    }
    next();
  });
  // Read the original bytes, including Vercel's replayed request stream. Never
  // reserialize req.body: that changes bytes covered by the provider signature.
  app.post("/product/payments/webhook", async (req, res) => {
    const raw = await new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = [];
      let size = 0;
      req.on("data", (chunk) => {
        const b = Buffer.from(chunk);
        size += b.length;
        if (size <= 65536) chunks.push(b);
      });
      req.on("end", () =>
        size > 65536
          ? reject(
              new AppError(
                413,
                "BODY_TOO_LARGE",
                "Payment notification is too large.",
              ),
            )
          : resolve(Buffer.concat(chunks)),
      );
      req.on("error", reject);
      req.on("aborted", () =>
        reject(
          new AppError(
            400,
            "INCOMPLETE_BODY",
            "Incomplete payment notification.",
          ),
        ),
      );
    });
    res.json(
      await payments.webhook(raw, {
        modern: req.get("paystack-signature"),
        legacy: req.get("x-paystack-signature"),
      }),
    );
  });
  app.use(express.json({ limit: "24kb" }));
  app.use("/product", (req, res, next) => {
    if (
      !["GET", "HEAD"].includes(req.method) &&
      (req.get("x-kelzi") !== "1" ||
        (req.get("origin") && req.get("origin") !== config.origin))
    )
      return res
        .status(403)
        .json({ message: "Please use the Kelzi application." });
    next();
  });
  const readCookie = (req: express.Request, name: string) =>
    (req.headers.cookie || "")
      .split(";")
      .map((s) => s.trim())
      .find((s) => s.startsWith(name + "="))
      ?.slice(name.length + 1) || "";
  const setCookie = (
    res: express.Response,
    name: string,
    value: string,
    hours: number,
  ) =>
    res.cookie(name, value, {
      httpOnly: true,
      sameSite: "strict",
      secure: config.origin.startsWith("https:"),
      maxAge: hours * 3600000,
      path: "/",
    });
  const owner = (req: express.Request) =>
    product.owner(readCookie(req, "kelzi_owner"));
  const guestCookieName = (code: string) =>
    "kelzi_guest_" + hash(code).slice(0, 16);
  const guest = async (req: express.Request) => {
    const code = z.string().min(20).max(80).parse(req.get("x-kelzi-table"));
    const g = await product.guest(readCookie(req, guestCookieName(code)));
    requireThat(
      g.code === code,
      "TABLE_CHANGED",
      "Please scan the correct table again.",
      401,
    );
    return g;
  };
  app.get("/product/health", async (_req, res) => {
    await product.db.query("SELECT 1");
    res.json({
      ok: true,
      ordering: "database",
      paymentMode:
        payments.mode === "live"
          ? "online-and-at-venue"
          : payments.mode === "test"
            ? "test-and-at-venue"
            : "at-venue",
    });
  });
  app.post("/product/auth/register", async (req, res) => {
    await product.limit("register:" + req.ip, 8, 3600000);
    requireThat(
      config.local || config.onboardingKey,
      "ONBOARDING_CLOSED",
      "Restaurant onboarding is by invitation. Please contact Groundwork.",
      403,
    );
    const { onboardingKey, ...input } = req.body || {};
    if (!config.local)
      requireThat(
        hash(String(onboardingKey || "")) === hash(config.onboardingKey!),
        "INVITE_REQUIRED",
        "Enter your restaurant onboarding code.",
        403,
      );
    setCookie(res, "kelzi_owner", await product.register(input), 8);
    res.status(201).json({ ok: true });
  });
  app.post("/product/auth/login", async (req, res) => {
    await product.limit("login:" + req.ip, 30);
    setCookie(res, "kelzi_owner", await product.login(req.body), 8);
    res.json({ ok: true });
  });
  app.post("/product/auth/logout", async (req, res) => {
    await product.logout(readCookie(req, "kelzi_owner"));
    res.clearCookie("kelzi_owner", { path: "/" });
    res.json({ ok: true });
  });
  app.get("/product/merchant", async (req, res) => {
    const u = await owner(req),
      data = await product.dashboard(u);
    res.json({
      ...data,
      orders: await payments.attach(data.orders),
      payments: payments.availability(u.venue_id),
    });
  });
  app.post("/product/menu", async (req, res) =>
    res.status(201).json(await product.menu(await owner(req), req.body)),
  );
  app.post("/product/menu/:id", async (req, res) =>
    res.json(
      await product.menu(await owner(req), req.body, String(req.params.id)),
    ),
  );
  app.post("/product/tables", async (req, res) =>
    res.status(201).json(await product.table(await owner(req), req.body)),
  );
  app.post("/product/tables/:id/close", async (req, res) =>
    res.json(await product.closeVisit(await owner(req), String(req.params.id))),
  );
  app.get("/product/tables/:id/qr", async (req, res) => {
    const u = await owner(req);
    const table = await one(
      product.db,
      "SELECT * FROM product_tables WHERE id=$1 AND venue_id=$2",
      [req.params.id, u.venue_id],
    );
    requireThat(table, "NOT_FOUND", "Table not found.", 404);
    res
      .type("image/svg+xml")
      .attachment(
        "kelzi-table-" + table.label.replace(/[^a-z0-9]/gi, "-") + ".svg",
      )
      .send(
        await QRCode.toString(config.origin + "/app?table=" + table.code, {
          type: "svg",
          margin: 3,
          errorCorrectionLevel: "M",
        }),
      );
  });
  app.post("/product/orders/:id", async (req, res) =>
    res.json(
      await product.updateOrder(
        await owner(req),
        String(req.params.id),
        req.body,
      ),
    ),
  );
  app.post("/product/guest/claim", async (req, res) => {
    await product.limit("claim:" + req.ip, 60);
    const { code } = z
      .object({ code: z.string().min(20).max(80) })
      .strict()
      .parse(req.body);
    setCookie(
      res,
      guestCookieName(code),
      await product.claim(code, readCookie(req, guestCookieName(code))),
      12,
    );
    res.json({ ok: true });
  });
  app.get("/product/guest", async (req, res) => {
    const g = await guest(req),
      data = await product.guestView(g);
    res.json({
      ...data,
      orders: await payments.attach(data.orders),
      payments: payments.availability(g.venue_id),
    });
  });
  app.post("/product/guest/orders/:id/checkout", async (req, res) => {
    const g = await guest(req);
    await product.limit("checkout:" + g.token_hash, 10, 60000);
    res.json(await payments.start(g, String(req.params.id), req.body));
  });
  app.post("/product/guest/payments/:id/check", async (req, res) => {
    const g = await guest(req);
    await product.limit("payment-check:" + g.token_hash, 20, 60000);
    res.json(await payments.check(g, String(req.params.id)));
  });
  app.post("/product/merchant/payments/:id/check", async (req, res) => {
    const u = await owner(req);
    await product.limit("payment-check-owner:" + u.id, 20, 60000);
    res.json(await payments.checkOwner(u, String(req.params.id)));
  });
  app.post("/product/guest/orders", async (req, res) => {
    const g = await guest(req);
    await product.limit("order:" + g.token_hash, 30, 60000);
    res
      .status(201)
      .json(await product.order(g, req.get("idempotency-key") || "", req.body));
  });
  app.use("/product", (_req, res) =>
    res.status(404).json({ message: "Endpoint not found." }),
  );
  app.get(["/app", "/app.html"], (req, res) => {
    if (req.path !== "/app") {
      const query = req.originalUrl.indexOf("?");
      return res.redirect(
        308,
        "/app" + (query < 0 ? "" : req.originalUrl.slice(query)),
      );
    }
    res.sendFile(
      fileURLToPath(new URL("../../public/app.html", import.meta.url)),
    );
  });
  app.use(
    express.static(fileURLToPath(new URL("../../public", import.meta.url))),
  );
  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      if (err instanceof z.ZodError)
        return res.status(400).json({
          code: "INVALID_INPUT",
          message: "Please check the supplied fields.",
        });
      if (err instanceof AppError)
        return res
          .status(err.status)
          .json({ code: err.code, message: err.message });
      console.error(
        "Kelzi request failed",
        err instanceof Error ? err.name : "unknown",
      );
      res.status(500).json({
        code: "UNAVAILABLE",
        message: "We couldn’t complete that request. Please try again.",
      });
    },
  );
  return app;
}
