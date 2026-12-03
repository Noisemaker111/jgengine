import { resolveBackendUrl } from "@jgengine/cloudflare/client";

const viteEnv = (import.meta as { env?: Record<string, string | undefined> }).env;

/** Where `jgengine dev` serves the backend when nothing else is configured. */
const LOCAL_BACKEND_URL = "http://127.0.0.1:8787";

const configured = viteEnv?.["VITE_JG_BACKEND_URL"]?.trim() || undefined;
const repoPreview = viteEnv?.["VITE_JG_REPO_PREVIEW"] === "1";

if (viteEnv?.["MODE"] !== undefined && !configured && !repoPreview) {
  console.warn(`degraded: VITE_JG_BACKEND_URL is not set, so LLMville looks for its backend at ${LOCAL_BACKEND_URL}`);
}

let resolved: string | null | undefined = repoPreview ? undefined : (configured ?? LOCAL_BACKEND_URL);

/** The backend's URL: undefined while a repository preview is still reading it, null when the preview has none. */
export function backendUrl(): string | null | undefined {
  return resolved;
}

/** Reads a repository preview's backend from its published manifest; other builds know it already. */
export async function resolveBackend(): Promise<string | null> {
  if (resolved === undefined) resolved = await resolveBackendUrl("llmville", configured);
  return resolved;
}
