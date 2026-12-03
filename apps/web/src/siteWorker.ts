/**
 * The site's Cloudflare Worker. Pages and files are static assets, served before the Worker runs;
 * the Worker answers the GitHub API proxy, the agent text files (`/llms.txt`, `/llms-full.txt`,
 * `/agents.md`), and anything else with the prerendered not-found page and a 404. `/sitemap.xml`
 * is a static file the prerender writes from the page list.
 */
import { buildLlmsFullTxt, buildLlmsTxt } from "./lib/agentDocs";

interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
}

const text = (build: () => string, type: string) => (): Response =>
  new Response(build(), { headers: { "Content-Type": `${type}; charset=utf-8` } });

type Handler = (request: Request) => Response | Promise<Response>;

/** Path → method → handler. */
export function siteWorker(githubProxy: Handler, githubContributions: Handler) {
  const routes: Record<string, Partial<Record<string, Handler>>> = {
    "/api/github-proxy": { GET: githubProxy, POST: githubProxy },
    "/api/github-contributions": { GET: githubContributions },
    "/llms.txt": { GET: text(buildLlmsTxt, "text/plain") },
    "/llms-full.txt": { GET: text(buildLlmsFullTxt, "text/plain") },
    "/agents.md": { GET: text(buildLlmsFullTxt, "text/markdown") },
  };
  return {
    async fetch(request: Request, env: Env): Promise<Response> {
      const url = new URL(request.url);
      const route = routes[url.pathname];
      if (route !== undefined) {
        const handler = route[request.method] ?? (request.method === "HEAD" ? route["GET"] : undefined);
        if (handler === undefined) return new Response("Method Not Allowed", { status: 405, headers: { Allow: Object.keys(route).join(", ") } });
        return handler(request);
      }
      const page = await env.ASSETS.fetch(new Request(new URL("/404", url), { headers: request.headers }));
      return new Response(page.body, { status: 404, headers: page.headers });
    },
  };
}
