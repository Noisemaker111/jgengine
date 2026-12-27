// The repository's own import graph: which tracked source file imports which. `verify:fast`
// walks it backwards from the changed files, so a test, a type-check or a game boot runs
// when its own import closure reaches the change, and not merely because it lives in a
// package that depends on the changed one.
//
// Every edge errs wide. Type-only imports count (a type change can break a type-check, and
// with `verbatimModuleSyntax` an inline `type` specifier still loads the module), and an
// in-repo specifier this cannot resolve marks its importer `opaque`: a caller treats an
// opaque file as reaching everything, so a missed edge costs time, never a silent pass. A source
// file named in a string (a script a test starts, a worker's entry) is an edge too (`namedFiles`).
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, posix as posixPath } from "node:path";

import { effectivePaths } from "./sourcePaths";

const PARSED = /\.[cm]?[jt]sx?$/;
/** A call that runs code in another process or worker. */
const STARTS_CODE = /\bBun\.spawn(?:Sync)?\s*\(|\bnew\s+Worker\s*\(/;
/**
 * The child_process calls, which start a process only in a file that imports that module: a game's
 * `spawn(` places an entity, and counting it made every test that loads the entity store a starter.
 */
const CHILD_PROCESS_CALL = /\b(?:spawnSync|spawn|execSync|execFileSync|execFile|exec|fork)\s*\(/;
const CHILD_PROCESS = new Set(["node:child_process", "child_process"]);
const EXTENSIONS = ["", ".ts", ".tsx", ".mts", ".cts", ".d.ts", ".js", ".jsx", ".mjs", "/index.ts", "/index.tsx", "/index.js"];

export interface ImportGraph {
  /** Every tracked or untracked-but-not-ignored file, repo-relative with `/`. */
  files: ReadonlySet<string>;
  /** Source file -> the in-repo files it imports. */
  imports: ReadonlyMap<string, readonly string[]>;
  /** File -> the source files that import it. */
  importers: ReadonlyMap<string, readonly string[]>;
  /** Source file -> its in-repo specifiers that resolved to no file; see the header. */
  opaque: ReadonlyMap<string, readonly string[]>;
  /** Source files that start a process or a worker: what they run may be a name no string here spells. */
  starters: ReadonlySet<string>;
  /** Source file -> the in-repo files a string in it names (a script to spawn, a worker entry); also in `imports`. */
  named: ReadonlyMap<string, readonly string[]>;
}

/** Import specifiers in a source file: static, type-only, dynamic, re-export and require forms. */
export function specifiers(text: string): string[] {
  const found: string[] = [];
  const pattern = /(?:^|[^\w$.])(?:import|export)\s*(?:[^"'();]*?\sfrom\s*)?["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']|require\s*\(\s*["']([^"']+)["']/g;
  for (const match of text.matchAll(pattern)) {
    const specifier = match[1] ?? match[2] ?? match[3];
    if (specifier !== undefined) found.push(specifier);
  }
  return found;
}

/**
 * Source files a file names in a string rather than imports: a script a test starts
 * (`spawnSync("bun", ["scripts/land.ts"])`, `join(import.meta.dir, `${tool}-dev.ts`)`) or a worker
 * (`new Worker(new URL("./plantGrowWorker.ts", import.meta.url))`). Each is a pattern: a template's
 * `${...}` matches any run of characters within one path segment.
 */
function namedFiles(text: string): string[] {
  const found = new Set<string>();
  for (const match of text.matchAll(/["'`]((?:[\w@.\/-]|\$\{[^}`]*\})+\.(?:[cm]?[jt]sx?))["'`]/g)) {
    const name = match[1]!;
    if (!name.startsWith("@") && !name.startsWith("/")) found.add(name);
  }
  return [...found];
}

/** The files in `all` a {@link namedFiles} name stands for, read beside `from` and from the repository root. */
function resolveNamed(name: string, from: string, all: ReadonlySet<string>, byDir: () => ReadonlyMap<string, readonly string[]>): string[] {
  const hits: string[] = [];
  for (const path of new Set([posixPath.normalize(posixPath.join(posixPath.dirname(from), name)), posixPath.normalize(name)])) {
    if (path.startsWith("..")) continue;
    const hole = path.indexOf("${");
    if (hole < 0) {
      if (all.has(path)) hits.push(path);
      continue;
    }
    const dir = path.slice(0, path.lastIndexOf("/", hole) + 1);
    const pattern = new RegExp(`^${path.slice(dir.length).split(/\$\{[^}]*\}/).map((part) => part.replace(/[.*+?^()|[\]\\]/g, "\\$&")).join("[^/]*")}$`);
    for (const file of byDir().get(dir) ?? []) if (pattern.test(file.slice(dir.length))) hits.push(file);
  }
  return hits;
}

/** Tracked and untracked (not ignored) files: the tree a lane is about to push. */
export function repoFiles(root: string): string[] {
  const result = spawnSync("git", ["ls-files", "-co", "--exclude-standard"], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(`git ls-files: ${(result.stderr ?? "").trim()}`);
  return (result.stdout ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.includes("node_modules/"));
}

interface Alias {
  key: string;
  targets: string[];
}

interface WorkspacePackage {
  name: string;
  dir: string;
}

/** True for a specifier that names code in this repository rather than an npm dependency. */
function inRepoBare(specifier: string, packages: readonly WorkspacePackage[], aliases: readonly Alias[]): boolean {
  if (specifier.startsWith("@jgengine/") || specifier.startsWith("@games/") || specifier.startsWith("@/")) return true;
  if (packages.some((pkg) => specifier === pkg.name || specifier.startsWith(`${pkg.name}/`))) return true;
  return aliases.some((alias) => (alias.key.endsWith("/*") ? specifier.startsWith(alias.key.slice(0, -1)) : specifier === alias.key));
}

/**
 * Build the graph over `files`. `readText` is injectable for tests; `packages` names the
 * workspace packages so `@games/harbor-heat/...` and `@llmville/game/...` resolve.
 */
export function buildImportGraph(
  root: string,
  files: readonly string[],
  options: { readText?: (path: string) => string; packages?: readonly WorkspacePackage[]; tsconfigs?: ReadonlyMap<string, Alias[]>; missingTargets?: ReadonlySet<string> } = {},
): ImportGraph {
  const all = new Set(files);
  const namedTargets = options.missingTargets === undefined ? all : new Set([...all, ...options.missingTargets]);
  const readText = options.readText ?? ((path: string): string => readFileSync(join(root, path), "utf8"));
  const packages = [...(options.packages ?? [])].sort((a, b) => b.name.length - a.name.length);
  const aliasCache = new Map<string, Alias[]>(options.tsconfigs ?? []);

  /** The `paths` in effect for files under `dir`: the nearest tsconfig.json up the tree. */
  const aliasesFor = (dir: string): Alias[] => {
    const cached = aliasCache.get(dir);
    if (cached !== undefined) return cached;
    let found: Alias[];
    const config = dir === "" ? "tsconfig.base.json" : `${dir}/tsconfig.json`;
    if (all.has(config) || (options.tsconfigs === undefined && existsSync(join(root, config)))) {
      const effective = effectivePaths(join(root, config));
      found =
        effective === undefined
          ? []
          : Object.entries(effective.paths)
              // A `layer-rules/` target is a ban the type-check enforces (core's `three`), not a file in this
              // repository: left in, every `import "three"` read as unresolved and reached every core change.
              .filter(([, targets]) => !targets.some((target) => target.includes("layer-rules/")))
              .map(([key, targets]) => ({
                key,
                targets: targets.map((target) => posixPath.normalize(posixPath.join(relPosix(root, effective.dir), target))),
              }))
              .sort((a, b) => b.key.length - a.key.length);
    } else {
      found = dir === "" ? [] : aliasesFor(parentDir(dir));
    }
    aliasCache.set(dir, found);
    return found;
  };

  const firstFile = (base: string, withDeleted: boolean): string | undefined => {
    const clean = base.replace(/\/$/, "");
    const has = (path: string): boolean => all.has(path) || (withDeleted && options.missingTargets?.has(path) === true);
    for (const ext of EXTENSIONS) if (has(`${clean}${ext}`)) return `${clean}${ext}`;
    // ESM-style `./x.js` names the emitted file; the source beside it is `x.ts` or `x.d.ts`.
    const stem = clean.replace(/\.[cm]?jsx?$/, "");
    if (stem !== clean) for (const ext of [".ts", ".tsx", ".mts", ".cts", ".d.ts"]) if (has(`${stem}${ext}`)) return `${stem}${ext}`;
    return undefined;
  };

  /** A `paths` match: the file it names, `null` when the key matches but no file exists, or undefined when no key matches. */
  const throughAliases = (bare: string, aliases: readonly Alias[], withDeleted: boolean): string | null | undefined => {
    for (const alias of aliases) {
      const wildcard = alias.key.endsWith("/*");
      if (wildcard ? !bare.startsWith(alias.key.slice(0, -1)) : alias.key !== bare) continue;
      const rest = wildcard ? bare.slice(alias.key.length - 1) : "";
      for (const target of alias.targets) {
        const file = firstFile(wildcard ? target.replace("*", rest) : target, withDeleted);
        if (file !== undefined) return file;
      }
      return null;
    }
    return undefined;
  };

  // A shared file (the UI registry) is compiled inside whichever program imports it, under that
  // program's `paths`, so a specifier its own directory cannot resolve tries every tsconfig's.
  let everyAlias: Alias[] | undefined;
  const allAliases = (): Alias[] => {
    if (everyAlias !== undefined) return everyAlias;
    const seen = new Map<string, Alias>();
    for (const file of all) {
      if (!/(^|\/)tsconfig(\.base)?\.json$/.test(file)) continue;
      for (const alias of aliasesFor(file.includes("/") ? posixPath.dirname(file) : "")) seen.set(`${alias.key} => ${alias.targets.join("|")}`, alias);
    }
    everyAlias = [...seen.values()].sort((a, b) => b.key.length - a.key.length);
    return everyAlias;
  };

  const resolveOne = (specifier: string, from: string, withDeleted = false): { file?: string | undefined; inRepo: boolean } => {
    const bare = specifier.replace(/[?#].*$/, "");
    if (bare.startsWith(".")) {
      const file = firstFile(posixPath.normalize(posixPath.join(posixPath.dirname(from), bare)), withDeleted);
      return { file, inRepo: true };
    }
    const aliases = aliasesFor(posixPath.dirname(from) === "." ? "" : posixPath.dirname(from));
    const own = throughAliases(bare, aliases, withDeleted);
    if (typeof own === "string") return { file: own, inRepo: true };
    for (const pkg of packages) {
      if (bare !== pkg.name && !bare.startsWith(`${pkg.name}/`)) continue;
      const rest = bare.slice(pkg.name.length + 1);
      const candidates = rest.length === 0 ? [`${pkg.dir}/src/index`, `${pkg.dir}/index`] : [`${pkg.dir}/src/${rest}`, `${pkg.dir}/${rest}`];
      for (const candidate of candidates) {
        const file = firstFile(candidate, withDeleted);
        if (file !== undefined) return { file, inRepo: true };
      }
    }
    const any = throughAliases(bare, allAliases(), withDeleted);
    if (typeof any === "string") return { file: any, inRepo: true };
    return { inRepo: own === null || any === null || inRepoBare(bare, packages, aliases) };
  };

  let filesByDir: Map<string, string[]> | undefined;
  const byDir = (): ReadonlyMap<string, readonly string[]> => {
    if (filesByDir !== undefined) return filesByDir;
    filesByDir = new Map();
    for (const file of namedTargets) {
      const dir = file.slice(0, file.lastIndexOf("/") + 1);
      const into = filesByDir.get(dir);
      if (into === undefined) filesByDir.set(dir, [file]);
      else into.push(file);
    }
    return filesByDir;
  };

  const imports = new Map<string, string[]>();
  const importers = new Map<string, string[]>();
  const opaque = new Map<string, string[]>();
  const starters = new Set<string>();
  const namedBy = new Map<string, string[]>();
  for (const file of files) {
    if (!PARSED.test(file)) continue;
    let text: string;
    try {
      text = readText(file);
    } catch {
      continue;
    }
    const targets = new Set<string>();
    const named = specifiers(text);
    for (const specifier of named) {
      const resolved = resolveOne(specifier, file);
      if (options.missingTargets !== undefined) {
        const beforeDeletion = resolveOne(specifier, file, true).file;
        if (beforeDeletion !== undefined && options.missingTargets.has(beforeDeletion)) targets.add(beforeDeletion);
      }
      if (resolved.file !== undefined) targets.add(resolved.file);
      else if (resolved.inRepo && !/\.(css|svg|png|jpe?g|webp|gif|glb|gltf|bin|hdr|exr|ktx2|wasm|mp3|ogg|wav|ttf|otf|woff2?|txt|md)$/i.test(specifier.replace(/[?#].*$/, ""))) {
        opaque.set(file, [...(opaque.get(file) ?? []), specifier]);
      }
    }
    const spelled = new Set<string>();
    for (const name of namedFiles(text)) for (const target of resolveNamed(name, file, namedTargets, byDir)) if (target !== file) spelled.add(target);
    if (spelled.size > 0) namedBy.set(file, [...spelled].sort());
    for (const target of spelled) targets.add(target);
    if (STARTS_CODE.test(text) || (named.some((specifier) => CHILD_PROCESS.has(specifier)) && CHILD_PROCESS_CALL.test(text))) starters.add(file);
    const list = [...targets].sort();
    imports.set(file, list);
    for (const target of list) {
      const into = importers.get(target);
      if (into === undefined) importers.set(target, [file]);
      else into.push(file);
    }
  }
  return { files: all, imports, importers, opaque, starters, named: namedBy };
}

/** Every file whose import closure contains one of `seeds`, the seeds included. */
export function reverseReach(graph: ImportGraph, seeds: Iterable<string>): Set<string> {
  const reached = new Set<string>();
  const queue = [...seeds];
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (reached.has(file)) continue;
    reached.add(file);
    for (const importer of graph.importers.get(file) ?? []) if (!reached.has(importer)) queue.push(importer);
  }
  return reached;
}

/** Every file `entry` imports, directly or not, `entry` included. */
export function closure(graph: ImportGraph, entries: Iterable<string>): Set<string> {
  const reached = new Set<string>();
  const queue = [...entries];
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (reached.has(file)) continue;
    reached.add(file);
    for (const target of graph.imports.get(file) ?? []) if (!reached.has(target)) queue.push(target);
  }
  return reached;
}

function parentDir(dir: string): string {
  const parent = posixPath.dirname(dir);
  return parent === "." ? "" : parent;
}

function relPosix(root: string, path: string): string {
  const normalRoot = root.replaceAll("\\", "/").replace(/\/$/, "");
  const normal = path.replaceAll("\\", "/");
  if (normal === normalRoot) return "";
  return normal.startsWith(`${normalRoot}/`) ? normal.slice(normalRoot.length + 1) : normal;
}
