import { githubContributionsHandler, githubProxyHandler } from "./api/github/server";
import { siteWorker } from "./siteWorker";

const site = siteWorker(githubProxyHandler({}), githubContributionsHandler({}));

export default {
  async fetch(request: Request, env: Parameters<typeof site.fetch>[1]): Promise<Response> {
    const response = await site.fetch(request, { ASSETS: env.ASSETS });
    const headers = new Headers(response.headers);
    headers.set("X-Robots-Tag", "noindex, nofollow");
    return new Response(response.body, { status: response.status, headers });
  },
};
