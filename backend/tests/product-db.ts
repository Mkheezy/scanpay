import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDB } from "../src/db.ts";

// Opt in to hosted tests explicitly. Each suite owns a fresh schema and only
// removes that schema; the app's public schema is never seeded or truncated.
export async function productTestDatabase() {
  const remote = process.env.KELZI_TEST_DATABASE_URL;
  if (!remote) {
    const dir = await mkdtemp(join(tmpdir(), "kelzi-product-"));
    return {
      open: () => openDB(join(dir, "db")),
      cleanup: () => rm(dir, { recursive: true, force: true }),
    };
  }
  const url = new URL(remote);
  if (!["postgres:", "postgresql:"].includes(url.protocol))
    throw Error("KELZI_TEST_DATABASE_URL must be a PostgreSQL connection.");
  if (url.hostname.endsWith(".neon.tech") && url.hostname.includes("-pooler."))
    throw Error("Use an unpooled Neon URL for isolated test schemas.");
  const schema = "kelzi_test_" + randomUUID().replaceAll("-", "");
  const admin = await openDB(remote);
  try {
    await admin.query(`CREATE SCHEMA "${schema}"`);
  } finally {
    await admin.close();
  }
  url.searchParams.set("options", `-c search_path=${schema}`);
  return {
    open: () => openDB(url.href),
    cleanup: async () => {
      const admin = await openDB(remote);
      try {
        await admin.query(`DROP SCHEMA "${schema}" CASCADE`);
      } finally {
        await admin.close();
      }
    },
  };
}
