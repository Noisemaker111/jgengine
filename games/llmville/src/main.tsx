/** @jsxImportSource @jgengine/core/ui/jsx */
import ReactDOM from "@jgengine/core/ui/jsx/client.view";

import { LlmvilleApp } from "./app";
import { readOptimisticConvexToken } from "./auth/sessionToken";
import { registerServiceWorker } from "./pwa/serviceWorker";
import { loadGameSessionModule } from "./runtime/gameRoutePreload";
import { loadAuthScreenModule } from "./user/authScreenPreload";
import { pathAddress, screenRouter } from "./screens/screenRouter";

const rootElement = document.getElementById("app");

if (!rootElement) {
  throw new Error("Root element not found");
}

screenRouter.install(pathAddress());

if (!rootElement.innerHTML) {
  const root = ReactDOM.createRoot(rootElement);
  root.render(<LlmvilleApp />);
}

registerServiceWorker();

// A remembered login almost always lands in the 3D world, whose chunk (three.js
// + the engine draw runtime) is the single biggest download. Warm it on idle after first paint so it
// arrives in parallel with auth — by the time "Continue" is clicked it is cached,
// not a 5-second wait. New visitors land on /login instead, so warm the small
// auth-screen chunk and keep the giant game download off their critical path.
{
  const warm = readOptimisticConvexToken()
    ? () => void loadGameSessionModule()
    : () => void loadAuthScreenModule();
  const idle = (window as typeof window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => void;
  }).requestIdleCallback;
  if (idle) idle(warm, { timeout: 2000 });
  else window.setTimeout(warm, 200);
}

if (import.meta.env.DEV && new URLSearchParams(location.search).get("capture") === "1") {
  const capture = document.documentElement.dataset;
  capture["jgCapture"] = "preparing";
  const observer = new MutationObserver(ready);
  observer.observe(document.body, { attributes: true, childList: true, subtree: true });
  function ready() {
    if (!document.querySelector("canvas[data-rune-live='1']")) return;
    observer.disconnect();
    requestAnimationFrame(() => requestAnimationFrame(() => { capture["jgCapture"] = "ready"; }));
  }
  ready();
}
