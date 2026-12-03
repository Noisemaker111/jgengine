import { httpRouter } from "@jgengine/cloudflare/server";

import {
  agentApiIndex,
  agentApiPing,
  agentApiPlaybook,
} from "./agentApiHttp";

const http = httpRouter();

http.route({
  path: "/agent/api/v1",
  method: "GET",
  handler: agentApiIndex,
});

http.route({
  path: "/agent/api/v1/playbook",
  method: "GET",
  handler: agentApiPlaybook,
});

http.route({
  path: "/agent/api/v1/ping",
  method: "GET",
  handler: agentApiPing,
});

export default http;
