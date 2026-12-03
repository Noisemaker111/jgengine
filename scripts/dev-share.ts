import { fileURLToPath } from "node:url";

import { runDev } from "../packages/jgengine/src/dev";

const [target, ...args] = process.argv.slice(2);
if (target !== "site" && target !== "games") {
  console.error("usage: bun run dev:share site|games [--port <n>]");
  process.exit(target === "--help" || target === "-h" ? 0 : 1);
}

const app = fileURLToPath(new URL(target === "site" ? "../apps/web/" : "../apps/dev/", import.meta.url));
process.exit(await runDev([app, "--share", ...args]));
