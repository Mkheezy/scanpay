import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { JSDOM, CookieJar } from "jsdom";
import { one } from "../src/db.ts";
import { productTestDatabase } from "./product-db.ts";
import { Product, migrateProduct } from "../src/product/service.ts";
import { createProductApp } from "../src/product/app.ts";
// DOM-level client integration. This does not replace visual browser QA.
test("restaurant setup and guest lost-response retry use the actual API without duplicate orders", async (t) => {
  const fixture = await productTestDatabase();
  const db = await fixture.open();
  t.after(async () => {
    await db.close();
    await fixture.cleanup();
  });
  await migrateProduct(db);
  const product = new Product(db),
    server = createProductApp(product, {
      origin: "http://localhost",
      local: true,
    }).listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.once("listening", r));
  const origin = "http://127.0.0.1:" + (server.address() as any).port;
  const html = await readFile(
      new URL("../public/app.html", import.meta.url),
      "utf8",
    ),
    script = await readFile(
      new URL("../public/product-app.js", import.meta.url),
      "utf8",
    ),
    jar = new CookieJar(),
    windows: JSDOM[] = [];
  let loseResponse = false;
  async function page(query = "") {
    const dom = new JSDOM(html, {
      url: origin + "/app" + query,
      runScripts: "outside-only",
      cookieJar: jar,
    });
    windows.push(dom);
    const w = dom.window as any;
    w.matchMedia = () => ({ matches: true });
    w.HTMLElement.prototype.scrollIntoView = () => {};
    w.HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
    w.HTMLDialogElement.prototype.close = function () {
      this.open = false;
    };
    w.fetch = async (url: string, opts: any) => {
      const headers = {
        ...opts.headers,
        Cookie: jar.getCookieStringSync(origin),
      };
      const r = await fetch(new URL(url, origin), { ...opts, headers });
      for (const c of r.headers.getSetCookie()) jar.setCookieSync(c, origin);
      if (loseResponse && url.includes(encodeURIComponent("/guest/orders"))) {
        loseResponse = false;
        throw Error("Connection interrupted");
      }
      return r;
    };
    await w.eval("(async()=>{" + script + "})()");
    return w;
  }
  async function until(fn: () => boolean) {
    const deadline =
      Date.now() + (process.env.KELZI_TEST_DATABASE_URL ? 30000 : 5000);
    while (Date.now() < deadline) {
      if (fn()) return;
      await new Promise((r) => setTimeout(r, 10));
    }
    assert.fail("Client did not reach expected state");
  }
  function submit(w: any, id: string, values: Record<string, string>) {
    const f = w.document.querySelector(id);
    assert.ok(f, id);
    for (const [k, v] of Object.entries(values)) {
      const e = f.querySelector(`[name="${k}"]`);
      assert.ok(e, k);
      e.value = v;
    }
    f.dispatchEvent(new w.Event("submit", { bubbles: true, cancelable: true }));
  }
  try {
    let w = await page();
    w.document.querySelector("#authSwitch").click();
    submit(w, "#authForm", {
      venue: "UI Test Kitchen",
      email: "ui@example.test",
      password: "private-ui-fixture-only",
    });
    await until(() => !!w.document.querySelector('[data-view="menu"]'));
    w.document.querySelector('[data-view="menu"]').click();
    w.document.querySelector("#addItem").click();
    submit(w, "#itemForm", {
      name: "House burger",
      description: "Prepared to order",
      category: "Food",
      price: "145.00",
    });
    await until(() =>
      w.document
        .querySelector(".menu-card")
        ?.textContent.includes("House burger"),
    );
    w.document.querySelector('[data-view="tables"]').click();
    w.document.querySelector("#addTable").click();
    submit(w, "#tableForm", { label: "12" });
    await until(() => !!w.document.querySelector(".table-card a"));
    const url = w.document.querySelector(".table-card a").href;
    assert.equal(new URL(url).pathname, "/app");
    const code = new URL(url).search;
    let g = await page(code);
    g.document.querySelector("[data-add]").click();
    loseResponse = true;
    submit(g, "#guestOrderForm", {});
    await until(() => !!g.document.querySelector(".form-error"));
    assert.equal(
      (await one(db, "SELECT count(*)::integer AS n FROM product_orders")).n,
      1,
    );
    assert.ok(
      g.sessionStorage.getItem(
        "kelzi-product-pending:" + new URL(url).searchParams.get("table"),
      ),
    );
    submit(g, "#guestOrderForm", {});
    await until(() =>
      g.document
        .querySelector("#orderHistory")
        ?.textContent.includes("Received"),
    );
    assert.equal(
      (await one(db, "SELECT count(*)::integer AS n FROM product_orders")).n,
      1,
    );
    assert.equal(g.document.querySelector("#submitOrder").disabled, true);
    w = await page();
    await until(() => !!w.document.querySelector('[data-action="PREPARING"]'));
    for (const action of ["PREPARING", "READY", "SERVED"]) {
      w.document.querySelector(`[data-action="${action}"]`).click();
      await until(
        () =>
          !!w.document.querySelector(
            `[data-action="${{ PREPARING: "READY", READY: "SERVED", SERVED: "PAID" }[action]}"]`,
          ),
      );
    }
    w.document.querySelector('[data-action="PAID"]').click();
    submit(w, "#orderForm", {});
    await until(() =>
      w.document.querySelector("#notice")?.textContent.includes("recorded"),
    );
    g = await page(code);
    assert.match(
      g.document.querySelector("#orderHistory").textContent,
      /Paid at venue/,
    );
    assert.doesNotMatch(
      g.document.querySelector("#orderHistory").textContent,
      /Invalid Date/,
    );
    assert.equal(
      (
        await one(
          db,
          "SELECT count(*)::integer AS n FROM product_orders WHERE paid_at IS NOT NULL",
        )
      ).n,
      1,
    );
  } finally {
    for (const dom of windows) dom.window.close();
    await new Promise<void>((r) => server.close(() => r()));
  }
});
