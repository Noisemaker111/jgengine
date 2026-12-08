// jgengine.com's Worker name and runtime settings and the account it lives in: one home for local dev and the build (vite.config.ts) and the deploy (alchemy.run.ts, scripts/cloudflare.ts).

/** The one Cloudflare account this repo deploys to; pinned so a different login can't deploy it elsewhere. */
export const CLOUDFLARE_ACCOUNT = "3150a544745818eaa7d3603e3f7314c5";

export const SITE_WORKER = {
  name: "jgengine-web",
  compatibilityDate: "2026-08-29",
  compatibilityFlags: ["nodejs_compat"],
} as const;
