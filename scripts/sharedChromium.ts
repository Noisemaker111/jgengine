// One Chromium per test process for each set of launch flags. Bun runs a lane's test files one after
// another in one process, and each file used to launch and close its own browser: 33 browser test
// files meant 33+ cold Chromium starts per run, several at once across lanes, and that is where the
// flakes lived (#3198: a browser that died before its first navigation, a GPU process that dropped its
// device, a profile that never published its debugger port). A file now borrows the process's browser
// and its `close()` closes only the contexts and pages that file opened.
import { chromium, type Browser, type BrowserContext } from "playwright-core";

import { findChromeExecutable } from "./browser-lib";

const launched = new Map<string, Promise<Browser>>();

const DEFAULT_START_MS = 90_000;

/**
 * How long Chromium gets to start, apart from any test's own timeout: `JG_CHROME_START_MS`, else 90s.
 * A cold Windows start can take most of a minute, and it used to be counted against the 30s a test hook allowed.
 */
function resolveChromiumStartMs(env: NodeJS.ProcessEnv = process.env): number {
  const configured = Number(env["JG_CHROME_START_MS"]);
  return Number.isFinite(configured) && configured > 0 ? Math.floor(configured) : DEFAULT_START_MS;
}

function launch(args: readonly string[]): Promise<Browser> {
  const key = JSON.stringify(args);
  let browser = launched.get(key);
  if (browser === undefined) {
    const startMs = resolveChromiumStartMs();
    const startedAt = Date.now();
    browser = Promise.resolve()
      .then(() => chromium.launch({ executablePath: findChromeExecutable(), headless: true, args: [...args], timeout: startMs }))
      .catch((error: unknown) => {
        const reason = error instanceof Error ? error.message.split("\n")[0] : String(error);
        throw new Error(
          `Chromium did not start (flags ${key}) after ${Date.now() - startedAt}ms of its own ${startMs}ms start-up wait, which no test timeout counts against: ${reason}. Raise JG_CHROME_START_MS or set CHROME_PATH.`,
          { cause: error },
        );
      });
    // A launch that failed is not kept, so the next file launches afresh.
    browser.catch(() => launched.delete(key));
    launched.set(key, browser);
  }
  return browser;
}

process.once("beforeExit", () => {
  for (const browser of launched.values()) void browser.then((b) => b.close()).catch(() => {});
  launched.clear();
});

// Importing this module starts the default browser and waits for it, before any test hook runs, so the
// start-up time is spent at file load rather than inside a hook's timeout. A failed start fails the import
// with the start-up error instead of a bare hook timeout.
await launch(["--no-sandbox"]);

/**
 * The process's Chromium for `args`, as this file's own: everything it opens through the returned
 * browser (`newPage`, `newContext`) closes with its `close()`, and the browser stays up for the next file.
 */
export async function sharedChromium(args: readonly string[] = ["--no-sandbox"]): Promise<Browser> {
  const browser = await launch(args);
  if (!browser.isConnected()) {
    launched.delete(JSON.stringify(args));
    return sharedChromium(args);
  }
  const mine = new Set<BrowserContext>();
  return new Proxy(browser, {
    get(target, property, receiver) {
      if (property === "newContext") {
        return async (...options: Parameters<Browser["newContext"]>) => {
          const context = await target.newContext(...options);
          mine.add(context);
          return context;
        };
      }
      if (property === "newPage") {
        return async (...options: Parameters<Browser["newPage"]>) => {
          const page = await target.newPage(...options);
          mine.add(page.context());
          return page;
        };
      }
      if (property === "close") {
        return async () => {
          await Promise.all([...mine].map((context) => context.close().catch(() => {})));
          mine.clear();
        };
      }
      const value = Reflect.get(target, property, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}
