import { randomUUID } from "node:crypto";
import { createServer, request, type IncomingHttpHeaders, type IncomingMessage } from "node:http";
import type { AddressInfo, Socket } from "node:net";

import { privatePath } from "./shareFiles";

const QUICK_TUNNEL_HOST = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.trycloudflare\.com$/;

export function quickTunnelHost(host: string): boolean {
  return QUICK_TUNNEL_HOST.test(host);
}

export function publicPath(url: string, base = "/"): string | null {
  const raw = url.split("?", 1)[0] ?? "";
  if (!raw.startsWith("/") || raw.startsWith("//") || /%(?:2f|5c)/i.test(raw)) return null;
  try {
    const path = decodeURIComponent(raw);
    if (/[\\%#?\u0000-\u001f\u007f]/.test(path)) return null;
    const pathname = path.startsWith(base) ? path.slice(base.length - 1) : path;
    if (!pathname.startsWith("/@id/") && pathname.replace(/^\/@fs\/[a-z]:\//i, "/@fs/").includes(":")) return null;
    if (privatePath(path)) return null;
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

export type ShareOrigin = { port: number; base: string; allowFile?(path: string): Promise<boolean> };

export async function openShareProxy(getOrigin: () => ShareOrigin | undefined) {
  let hostname: string | undefined;
  const healthPath = `/_jgengine_share_${randomUUID()}`;
  const hasPublicHost = (req: IncomingMessage) => hostname !== undefined && req.headers.host === hostname;
  const sockets = new Set<Socket>();
  const proxy = createServer(async (req, res) => {
    res.setHeader("cache-control", "no-store");
    res.setHeader("x-robots-tag", "noindex, nofollow");
    if (!hasPublicHost(req)) { res.writeHead(421).end(); return; }
    if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405, { allow: "GET, HEAD" }).end(); return; }
    const origin = getOrigin();
    if (origin === undefined) { res.writeHead(503).end(); return; }
    const path = publicPath(req.url ?? "", origin.base);
    if (path === null) { res.writeHead(404).end(); return; }
    if (req.url === healthPath) { res.writeHead(204, { "x-jgengine-share": healthPath }).end(); return; }
    if (origin.allowFile !== undefined && !(await origin.allowFile(path).catch(() => false))) { res.writeHead(404).end(); return; }
    if (res.destroyed) return;
    if (getOrigin() !== origin) { res.writeHead(503).end(); return; }
    const { port } = origin;
    const upstream = request({
      hostname: "127.0.0.1", port, path: req.url, method: req.method,
      headers: upstreamHeaders(req, `127.0.0.1:${port}`),
    }, (response) => {
      const headers = { ...response.headers, "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" };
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
    const origin = getOrigin();
    if (origin === undefined || !hasPublicHost(req) || req.method !== "GET" || req.headers.origin !== `https://${hostname}` ||
        publicPath(req.url ?? "", origin.base) !== origin.base || req.headers.upgrade?.toLowerCase() !== "websocket" ||
        (protocol !== "vite-hmr" && protocol !== "vite-ping")) {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      return;
    }
    const { port } = origin;
    const upstream = request({
      hostname: "127.0.0.1", port, path: req.url, headers: upstreamHeaders(req, `127.0.0.1:${port}`, true),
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
