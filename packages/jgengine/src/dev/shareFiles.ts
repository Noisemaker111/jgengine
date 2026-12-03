import { lstat, realpath } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

const PRIVATE_SEGMENT = /^(?:\.env(?:$|\.)|\.dev\.vars(?:$|\.)|\.git$|\.wrangler$|\.ssh$|\.aws$|\.npmrc$|\.yarnrc(?:$|\.)|\.netrc$|\.pypirc$|__jgengine$|__open-in-editor(?:$|\.)|id_(?:rsa|ed25519|ecdsa|dsa)(?:$|\.)|.*\.(?:pem|key|crt|cer|der|p12|pfx)$)/i;

export function privatePath(path: string): boolean {
  return path.split(/[\\/]/).some((part) => {
    const name = part.split(":", 1)[0]?.trimEnd() ?? "";
    return name === "." || name === ".." || PRIVATE_SEGMENT.test(name.replace(/\.+$/, ""));
  });
}

export type ShareFileConfig = {
  root: string;
  base: string;
  publicDir: string;
  appType: "spa" | "mpa" | "custom";
  server: { fs: { allow: string[] } };
  resolve: { alias: ReadonlyArray<{ find: string | RegExp; replacement: string }> };
  fsDenyGlob?: (path: string) => boolean;
};

function within(root: string, path: string): boolean {
  const rel = relative(root, path);
  return !isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`);
}

function fsPath(url: string): string {
  const requested = url.slice("/@fs/".length);
  return resolve(isAbsolute(requested) ? requested : `/${requested}`);
}

export async function shareFileGuard(config: ShareFileConfig): Promise<(path: string) => Promise<boolean>> {
  const canonical = (path: string) => realpath(path).catch(() => undefined);
  const configured = [config.root, ...config.server.fs.allow];
  const roots = (await Promise.all(configured.map(canonical))).filter((path) => path !== undefined);
  if (config.publicDir !== "") {
    const publicRoot = await canonical(config.publicDir);
    if (publicRoot !== undefined && relative(config.publicDir, publicRoot) === "") roots.push(publicRoot);
    configured.push(config.publicDir);
  }
  const approved = [...configured, ...roots];
  const allowed = (path: string) => !privatePath(path) && !config.fsDenyGlob?.(path.split(sep).join("/"));
  async function check(file: string): Promise<boolean> {
    if (!allowed(file) || !approved.some((root) => within(root, file))) return false;
    for (let candidate = file; ; candidate = dirname(candidate)) {
      try {
        const target = await realpath(candidate);
        return allowed(target) && roots.some((root) => within(root, target));
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if ((code !== "ENOENT" && code !== "ENOTDIR") || dirname(candidate) === candidate ||
            (await lstat(candidate).catch(() => undefined))?.isSymbolicLink()) return false;
      }
    }
  }

  return async (path) => {
    const pathname = config.base !== "/" && path.startsWith(config.base) ? path.slice(config.base.length - 1) : path;
    if (pathname.startsWith("/@id/__x00__")) return true;
    if (pathname.startsWith("/@fs/")) {
      const file = fsPath(pathname);
      return (await Promise.all([check(file), check(join(file, "index"))])).every(Boolean);
    }
    const files = [join(config.root, pathname)];
    if (config.publicDir !== "") files.push(join(config.publicDir, pathname), join(config.publicDir, pathname, "index"));
    if (!pathname.endsWith("/") && !pathname.endsWith(".html")) {
      const alias = config.resolve.alias.find(({ find }) => typeof find === "string"
        ? pathname === find || pathname.startsWith(`${find}/`)
        : pathname.search(find) >= 0);
      const staticPath = alias === undefined ? pathname : pathname.replace(alias.find, alias.replacement);
      const staticFile = staticPath.startsWith("/@fs/") ? fsPath(staticPath)
        : alias !== undefined && isAbsolute(staticPath) ? staticPath : join(config.root, staticPath);
      files.push(staticFile, join(staticFile, "index"));
    }
    if (config.appType !== "custom") {
      if (!pathname.endsWith(".html")) {
        files.push(pathname.endsWith("/") ? join(config.root, pathname, "index.html") : join(config.root, `${pathname}.html`));
      }
      if (config.appType === "spa") files.push(join(config.root, "index.html"));
    }
    return (await Promise.all([...new Set(files)].map(check))).every(Boolean);
  };
}
