// This repo's own Cloudflare (jgengine.com, llmville and the jgengine-preview Pages project) as one Alchemy stack; plan and deploy with `bun run cloudflare` (scripts/cloudflare.ts).
// Not the shipped `jgengine deploy --preview` (packages/jgengine/src/deploy.ts): that runs on game makers' own accounts and stays on wrangler.
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import { adopt } from "alchemy/AdoptPolicy";
import { Build } from "alchemy/Command";
import { Effect } from "effect";
import { join } from "node:path";

import { CLOUDFLARE_ACCOUNT, SITE_WORKER } from "./apps/web/worker.settings";

/**
 * llmville.com still runs an older Worker (D1, three Durable Objects, crons, two secrets) that this repo never
 * deployed; the Convex client here has never been live. Turning this on replaces that game with this one, which is
 * Jon's call. Until then only throwaway stages deploy llmville, and production leaves the live Worker alone.
 */
const LLMVILLE_TAKEOVER = false;

/** LLMville's production Convex deployment; the client reads both addresses at build time. */
const LLMVILLE_CONVEX = {
  VITE_CONVEX_URL: "https://adorable-oriole-506.convex.cloud",
  VITE_CONVEX_SITE_URL: "https://adorable-oriole-506.convex.site",
};

const root = import.meta.dirname;
const site = join(root, "apps", "web", "dist");

/** @public The Alchemy CLI loads this stack (scripts/cloudflare.ts runs it). */
export default Alchemy.Stack(
  "JGEngine",
  {
    providers: Cloudflare.providers(),
    // State lives in the account, not in a checkout, so any machine with the Cloudflare login deploys the same stack.
    state: Cloudflare.state({ workerName: "jgengine-state", accountId: CLOUDFLARE_ACCOUNT }),
  },
  Effect.gen(function* jgengine() {
    const stage = yield* Alchemy.Stage;
    const live = stage === "prod";
    const named = (name: string) => (live ? name : `${name}-${stage}`);

    // jgengine.com. The site builds on this machine (it bakes game covers and reads models, which CI never touches), so
    // the deploy uploads the Vite build as it is: prerendered pages and files first, the Worker (src/worker.ts) for the rest.
    const web = yield* Cloudflare.Worker("Site", {
      name: named(SITE_WORKER.name),
      main: join(site, "server", "index.js"),
      bundle: false,
      assets: join(site, "client"),
      compatibility: { date: SITE_WORKER.compatibilityDate, flags: [...SITE_WORKER.compatibilityFlags] },
      observability: { enabled: true },
      routes: live
        ? [
            { pattern: "jgengine.com/*", zoneName: "jgengine.com" },
            { pattern: "www.jgengine.com/*", zoneName: "jgengine.com" },
          ]
        : undefined,
    }).pipe(adopt(live));

    // Pull request and main previews: a Direct Upload project with no production branch and no custom domain, so a
    // fork's build can never reach a real address. CI uploads to it (.github/workflows/publish-preview.yml).
    const previews = yield* Cloudflare.Pages.Project("Previews", {
      name: named("jgengine-preview"),
      productionBranch: "no-production",
    }).pipe(adopt(live));

    const outputs = { site: web.url, previews: previews.subdomain };
    if (!live || LLMVILLE_TAKEOVER) {
      // Convex goes first on a production takeover (`bunx convex deploy` in games/llmville/packages/backend), so the
      // client never calls a function the backend doesn't have yet.
      const client = yield* Build("LlmvilleClient", {
        command: "bun run build",
        cwd: join(root, "games", "llmville"),
        outdir: "dist",
        env: LLMVILLE_CONVEX,
        // The client compiles engine source from the same commit, so engine changes rebuild it too.
        memo: { include: ["**/*", "../shared/**", "../../packages/*/src/**"], exclude: ["dist/**", "node_modules/**"], lockfile: true },
      });
      const game = yield* Cloudflare.Worker("Llmville", {
        name: named("llmville"),
        // The build's output hash decides whether the upload changes; a memoized build always has one.
        assets: {
          directory: client.outdir,
          hash: client.hash.output as Alchemy.Output<string>,
          notFoundHandling: "single-page-application",
        },
        compatibility: { date: "2026-08-29" },
        routes: live
          ? [
              { pattern: "llmville.com/*", zoneName: "llmville.com" },
              { pattern: "www.llmville.com/*", zoneName: "llmville.com" },
            ]
          : undefined,
      }).pipe(adopt(live));
      return { ...outputs, llmville: game.url };
    }
    return outputs;
  }),
);
