import { randomUUID } from "node:crypto";
import { createServer, request, type IncomingHttpHeaders, type IncomingMessage } from "node:http";
import type { AddressInfo, Socket } from "node:net";

const QUICK_TUNNEL_HOST = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.trycloudflare\.com$/;
const PRIVATE_PATH = /^(?:\.env(?:$|\.)|\.dev\.vars(?:$|\.)|\.git$|\.wrangler$|\.ssh$|\.aws$|\.npmrc$|\.yarnrc(?:$|\.)|\.netrc$|\.pypirc$|__jgengine$|id_(?:rsa|ed25519|ecdsa|dsa)(?:$|\.)|.*\.(?:pem|key|crt|cer|der|p12|pfx)$)/i;

export function quickTunnelHost(host: string): boolean {
  return QUICK_TUNNEL_HOST.test(host);
}

export function publicPath(url: string): string | null {
  const raw = url.split("?", 1)[0] ?? "";
  if (!raw.startsWith("/") || raw.startsWith("//") || /%(?:2f|5c)/i.test(raw)) return null;
  try {
    const path = decodeURIComponent(raw);
    if (/[\\%#?\u0000-\u001f\u007f]/.test(path)) return null;
    if (path.split("/").some((part) => {
      const canonical = part.split(":", 1)[0]?.trimEnd() ?? "";
      return canonical === "." || canonical === ".." || PRIVATE_PATH.test(canonical.replace(/\.+$/, ""));
    })) return null;
    return path;
  } catch {
    return null;
  }
}

function upstreamHeaders(req: IncomingMessage, origin: string, upgrade = false): IncomingHttpHeaders {
  const headers: IncomingHttpHeaders = { host: origin };
  const keys = upgrade
    ? ["connection", "upgrade", "origin", "sec-websocket-key", "sec-websocket-version", "sec-websocket-protocol", "sec-websocket-extensions"]
    : ["accept", "accept-encoding", "accept-language", "if-none-match", "if-modified-since", "if-range", "range", "sec-fetch-dest", "sec-fetch-mode", "sec-fetch-site", "user-agent"];
  for (const key of keys) {
    const value = req.headers[key];
    if (value !== undefined) headers[key] = value;
  }
  return headers;
}

export async function openShareProxy(port: number, hmrPath: string) {
  let hostname: string | undefined;
  const healthPath = `/_jgengine_share_${randomUUID()}`;
  const origin = `127.0.0.1:${port}`;
  const hasPublicHost = (req: IncomingMessage) => hostname !== undefined && req.headers.host === hostname;
  const sockets = new Set<Socket>();
  const proxy = createServer((req, res) => {
    res.setHeader("cache-control", "no-store");
    if (!hasPublicHost(req)) { res.writeHead(421).end(); return; }
    if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405, { allow: "GET, HEAD" }).end(); return; }
    const path = publicPath(req.url ?? "");
    if (path === null) { res.writeHead(404).end(); return; }
    if (req.url === healthPath) { res.writeHead(204, { "x-jgengine-share": healthPath }).end(); return; }
    const upstream = request({
      hostname: "127.0.0.1", port, path: req.url, method: req.method,
      headers: upstreamHeaders(req, origin),
    }, (response) => {
      const headers = { ...response.headers, "cache-control": "no-store" };
      for (const key of ["connection", "keep-alive", "transfer-encoding", "set-cookie", "www-authenticate", "proxy-authenticate"]) {
        delete headers[key as keyof typeof headers];
      }
      if ((response.statusCode ?? 500) >= 500) {
        response.destroy();
        res.writeHead(502).end("The local dev server returned an error. See its terminal.");
        return;
      }
      res.writeHead(response.statusCode ?? 502, headers);
      response.on("error", () => res.destroy());
      response.pipe(res);
    });
    upstream.on("error", () => {
      if (res.headersSent) res.destroy();
      else res.writeHead(502).end();
    });
    res.once("close", () => upstream.destroy());
    upstream.end();
  });
  proxy.on("connection", (socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  proxy.on("upgrade", (req, socket, head) => {
    socket.on("error", () => socket.destroy());
    const protocol = req.headers["sec-websocket-protocol"];
    if (!hasPublicHost(req) || req.method !== "GET" || req.headers.origin !== `https://${hostname}` ||
        publicPath(req.url ?? "") !== hmrPath || req.headers.upgrade?.toLowerCase() !== "websocket" ||
        (protocol !== "vite-hmr" && protocol !== "vite-ping")) {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      return;
    }
    const upstream = request({
      hostname: "127.0.0.1", port, path: req.url, headers: upstreamHeaders(req, origin, true),
    });
    upstream.on("upgrade", (response, peer, initial) => {
      peer.on("error", () => socket.destroy());
      socket.once("close", () => peer.destroy());
      peer.once("close", () => socket.destroy());
      socket.write("HTTP/1.1 101 Switching Protocols\r\n");
      for (let i = 0; i < response.rawHeaders.length; i += 2) {
        socket.write(`${response.rawHeaders[i]}: ${response.rawHeaders[i + 1]}\r\n`);
      }
      socket.write("\r\n");
      if (head.length > 0) peer.write(head);
      if (initial.length > 0) socket.write(initial);
      peer.pipe(socket).pipe(peer);
    });
    upstream.on("response", (response) => {
      response.resume();
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
    });
    upstream.on("error", () => socket.destroy());
    socket.once("close", () => upstream.destroy());
    upstream.end();
  });
  await new Promise<void>((resolve, reject) => {
    proxy.once("error", reject);
    proxy.listen(0, "127.0.0.1", () => {
      proxy.off("error", reject);
      resolve();
    });
  });
  return {
    url: `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`,
    healthPath,
    setHostname(host: string) {
      if (hostname !== undefined || !quickTunnelHost(host)) throw new Error("Invalid Quick Tunnel hostname");
      hostname = host;
    },
    close: () => new Promise<void>((resolve) => {
      proxy.close(() => resolve());
      for (const socket of sockets) socket.destroy();
    }),
  };
}
