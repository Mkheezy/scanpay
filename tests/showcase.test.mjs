import test from "node:test";
import assert from "node:assert/strict";
import {
  totalOrder,
  splitBill,
  calculateScenario,
  validOrder,
} from "../site/model.mjs";
import { readFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../site");
test("menu order keeps integer cents and supports quantities", () => {
  assert.equal(
    totalOrder([
      { id: "burger", qty: 2 },
      { id: "water", qty: 2 },
    ]),
    35000,
  );
  assert.equal(totalOrder([]), 0);
  assert.throws(() => totalOrder([{ id: "burger", qty: -1 }]));
  assert.throws(() => totalOrder([{ id: "fake", qty: 1 }]));
  assert.throws(() => totalOrder([{ id: "water", qty: 21 }]));
});
test("split payment rounds cents and preserves the unpaid balance", () => {
  assert.deepEqual(splitBill(35000, 4, 15), {
    share: 8750,
    tip: 1313,
    total: 10063,
    remaining: 26250,
  });
  assert.deepEqual(splitBill(35000, 2, 10), {
    share: 17500,
    tip: 1750,
    total: 19250,
    remaining: 17500,
  });
  assert.equal(splitBill(17500, 1, 0).remaining, 0);
  assert.throws(() => splitBill(35000, 0, 15));
});
test("untrusted saved order data cannot become a rendered product", () => {
  assert.equal(
    validOrder({ items: [{ id: "burger", qty: 1 }], stage: 0, paid: false }),
    true,
  );
  for (const v of [
    null,
    {},
    { items: [{ id: "<script>", qty: 1 }], stage: 0, paid: false },
    { items: [], stage: 0, paid: false },
    { items: [{ id: "burger", qty: 1 }], stage: 99, paid: false },
    {
      items: [
        { id: "burger", qty: 1 },
        { id: "burger", qty: 1 },
      ],
      stage: 0,
      paid: false,
    },
  ])
    assert.equal(validOrder(v), false);
});
test("scenario calculator distinguishes time from financial returns", () => {
  assert.deepEqual(calculateScenario(120, 40, 2), {
    participating: 48,
    minutes: 96,
    hours: 41.6,
  });
  assert.equal(calculateScenario(20, 10, 0.5).hours, 26 / 60);
  assert.throws(() => calculateScenario(120, 110, 2));
});
test("all four pages have unique IDs and working local resources and routes", () => {
  for (const file of [
    "index.html",
    "experience.html",
    "restaurants.html",
    "opportunity.html",
  ]) {
    const html = readFileSync(resolve(root, file), "utf8"),
      ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(new Set(ids).size, ids.length, file);
    for (const m of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
      const ref = m[1];
      if (ref.startsWith("#"))
        assert(ids.includes(ref.slice(1)), `${file}: ${ref}`);
      else if (!/^(https?:|mailto:)/.test(ref)) {
        const [path, anchor] = ref.split("#");
        const target = resolve(
          root,
          path === "/app" ? "app.html" : path.replace(/^\//, ""),
        );
        assert(existsSync(target), `${file}: ${ref}`);
        if (anchor)
          assert(
            readFileSync(target, "utf8").includes(`id="${anchor}"`),
            `${file}: missing ${anchor}`,
          );
      }
    }
    assert(html.includes('name="viewport"'));
  }
});
