import { copyFile, mkdir } from "node:fs/promises";
import { DEMO_ASSETS } from "./demo-assets.mjs";
for (const file of DEMO_ASSETS) {
  const destination = new URL("../backend/public/" + file, import.meta.url);
  await mkdir(new URL(".", destination), { recursive: true });
  await copyFile(new URL("../site/" + file, import.meta.url), destination);
}
console.log(
  "Synced the Kelzi website and presentation into the local backend.",
);
