import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

import { gameSkeletonRequiredSummary, isAllowedGameSrcEntry } from "./gameShape";
import { cliVersion, findWorkspaceRoot, readPackageJson, resolveDependencyRange, sdkVersion, type PackageJson } from "./pkg";
import { inspectInstalledSdkGraph, installedPackageVersion, installedSdkVersions, sdkMinorNewer } from "./compatibility";
import { assessPrototypeLook } from "./prototypeLook";
import { runWorkspaceDoctor } from "./workspaceDoctor";

export interface Finding {
  ok: boolean;
  label: string;
  fix?: string | undefined;
}

function allEngineDeps(pkg: PackageJson): Record<string, string> {
  return Object.fromEntries(
    Object.entries({ ...pkg.dependencies, ...pkg.devDependencies }).filter(([name]) => name.startsWith("@jgengine/")),
  );
}

const SAVE_ENDPOINT_CALL = /\binstallSaveEndpoint\s*\(/;
const DEV_GUARD = /import\.meta\.env\.DEV/;

function collectSourceFiles(root: string): string[] {
  if (!existsSync(root)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    const full = join(root, entry.name);
    if (entry.isDirectory()) out.push(...collectSourceFiles(full));
    else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.includes(".test.")) out.push(full);
  }
  return out;
}

function unguardedSaveEndpointCallers(srcDir: string): string[] {
  return collectSourceFiles(srcDir).filter((file) => {
    const lines = readFileSync(file, "utf8").split("\n");
    return lines.some((line, index) => {
      if (!SAVE_ENDPOINT_CALL.test(line)) return false;
      const window = lines.slice(Math.max(0, index - 2), index + 1).join("\n");
      return !DEV_GUARD.test(window);
    });
  });
}

/** @internal */
export function diagnoseProject(dir: string): Finding[] {
  const findings: Finding[] = [];
  const pkg = readPackageJson(join(dir, "package.json"));
  if (pkg === null) {
    return [{ ok: false, label: "package.json readable", fix: `no package.json found in ${dir}` }];
  }

  const engineDeps = allEngineDeps(pkg);
  const graph = inspectInstalledSdkGraph(dir);
  const catalogRoot = findWorkspaceRoot(dir);
  findings.push({
    ok: true,
    label: `SDK inspection scope: ${graph.scope.project} direct consumers and installed SDK graph; workspace leaves not inspected${graph.scope.uninstalledCatalogPackages.length === 0 ? "" : `; catalog packages without a project install: ${graph.scope.uninstalledCatalogPackages.join(", ")}`}`,
  });
  findings.push({
    ok: graph.issues.length === 0,
    label: graph.nodes.some(node => node.name.startsWith("@jgengine/")) ? "installed SDK dependency identities are coherent" : "installed SDK dependency identities not inspected (no installed SDK packages)",
    fix: graph.issues.length === 0 ? undefined : `${graph.issues.map(issue => issue.message).join("; ")}. Review SDK declarations${catalogRoot === null ? "" : " in the shared catalog"} at ${catalogRoot ?? dir}/package.json and in linked consumers, then reinstall from that root. Ensure linked consumers use the same SDK package roots; a root install can leave private linked-package installs intact. Doctor has not changed declarations, installations, or lockfiles.`,
  });
  const newerSdk = installedSdkVersions(dir).filter(entry => sdkMinorNewer(entry.version, sdkVersion()));
  findings.push({
    ok: newerSdk.length === 0,
    label: "running CLI supports installed SDK minor",
    fix: `jgengine CLI ${cliVersion()} targets SDK ${sdkVersion()}, but installed ${newerSdk.map(entry => `${entry.name}@${entry.version}`).join(", ")} — update the project's jgengine devDependency to a CLI supporting this SDK`,
  });
  findings.push({
    ok: Object.keys(engineDeps).length > 0,
    label: "@jgengine/* dependencies declared",
    fix: "add the engine: bun add @jgengine/core three (or npx jgengine create for a fresh game)",
  });

  findings.push({
    ok: pkg.type === "module",
    label: 'package.json "type": "module"',
    fix: 'the engine is ESM-only; set "type": "module"',
  });

  findings.push({
    ok: pkg.scripts?.["dev"] !== undefined,
    label: '"dev" script present',
    fix: 'add "dev": "vite" so the standalone harness can launch',
  });

  const resolvedDeps = Object.entries(engineDeps).map(([name, declared]) => resolveDependencyRange(dir, name, declared));
  const catalogErrors = resolvedDeps.flatMap(entry => entry.error === undefined ? [] : [entry.error]);
  if (Object.values(engineDeps).some(range => range.startsWith("catalog:"))) {
    findings.push({ ok: catalogErrors.length === 0, label: "@jgengine/* catalogs resolve", fix: catalogErrors.join("; ") });
  }
  const ranges = new Set(resolvedDeps.flatMap(entry => entry.range === null || entry.range === "workspace:*" ? [] : [entry.range]));
  findings.push({
    ok: catalogErrors.length === 0 && ranges.size <= 1,
    label: "@jgengine/* versions aligned",
    fix: catalogErrors.length > 0
      ? "resolve the workspace catalog errors before comparing SDK versions"
      : `mixed ranges ${[...ranges].join(", ")} — align the @jgengine/* declarations${resolvedDeps.some(entry => entry.catalogSource !== undefined) ? " in the workspace catalog" : ""}, or run npx jgengine versions`,
  });

  const workspaceRoot = findWorkspaceRoot(dir);
  const usesWorkspaceProtocol = Object.values(engineDeps).includes("workspace:*");
  findings.push({
    ok: !usesWorkspaceProtocol || workspaceRoot !== null,
    label: "workspace:* deps only inside a workspace",
    fix: "this game was copied out of the engine monorepo — replace workspace:* with published versions (e.g. ^0.8.0)",
  });

  const tsconfigPath = join(dir, "tsconfig.json");
  const tsconfig = existsSync(tsconfigPath)
    ? (JSON.parse(readFileSync(tsconfigPath, "utf8")) as { compilerOptions?: { paths?: Record<string, string[]> } })
    : null;
  findings.push({ ok: tsconfig !== null, label: "tsconfig.json present", fix: "scaffold one with npx jgengine create" });
  const paths = tsconfig?.compilerOptions?.paths ?? {};
  const monorepoPaths = Object.values(paths)
    .flat()
    .filter((target) => target.includes("../../packages/"));
  const danglingPaths = monorepoPaths.filter((target) => !existsSync(resolve(dir, target.replace(/\/\*$/, ""))));
  findings.push({
    ok: danglingPaths.length === 0,
    label: "tsconfig paths resolve",
    fix: `paths point into a missing engine checkout (${danglingPaths[0] ?? ""}) — outside the monorepo, drop compilerOptions.paths and rely on node_modules`,
  });

  const deps = { ...pkg.dependencies, ...pkg.devDependencies, ...pkg.peerDependencies };
  if (engineDeps["@jgengine/core"] !== undefined) {
    findings.push({
      ok: deps["three"] !== undefined,
      label: "three present for the game player",
      fix: "bun add three (the shell renders through three.js)",
    });
  }

  findings.push({
    ok: existsSync(join(dir, "index.html")),
    label: "index.html present (standalone harness)",
    fix: "scaffold shape: index.html at the game root mounts /src/main.tsx",
  });
  findings.push({
    ok: existsSync(join(dir, "vite.config.ts")),
    label: "vite.config.ts present",
    fix: "the standalone harness runs on vite",
  });
  const artDirectionPath = join(dir, "src", "art-direction.md");
  const artDirection = existsSync(artDirectionPath) ? readFileSync(artDirectionPath, "utf8") : "";
  findings.push({ ok: artDirection.length > 0 && !artDirection.includes("TODO: fill in"), label: "src/art-direction.md is filled in", fix: "write the required art-direction sections before coding" });

  const configPath = join(dir, "src", "game.config.ts");
  const configOk =
    existsSync(configPath) &&
    /from\s+["']@jgengine\/core\/shell\/(defineGame|gameKit)\.draw["']/.test(readFileSync(configPath, "utf8"));
  findings.push({
    ok: configOk,
    label: 'src/game.config.ts defines the game via defineGame from "@jgengine/core/shell/gameKit.draw"',
    fix: "game.config.ts is the single entry — export const game = defineGame({...})",
  });

  const barrelPath = join(dir, "src", "index.tsx");
  const barrelOk =
    existsSync(barrelPath) &&
    /\bgame\b/.test(readFileSync(barrelPath, "utf8").match(/export\s*\{[^}]*\}/g)?.join(" ") ?? "");
  findings.push({
    ok: barrelOk,
    label: "src/index.tsx re-exports { game }",
    fix: 'add: export { game } from "./game.config";',
  });

  const srcDir = join(dir, "src");
  if (existsSync(srcDir)) {
    const strays = readdirSync(srcDir).filter((entry) => {
      const isDir = statSync(join(srcDir, entry)).isDirectory();
      return !isAllowedGameSrcEntry(entry, isDir);
    });
    findings.push({
      ok: strays.length === 0,
      label: "src/ holds only the skeleton (everything else under src/game/)",
      fix: `move ${strays.join(", ")} under src/game/ — src/ is only ${gameSkeletonRequiredSummary()} (plus optional loop.ts, world.ts, preview.tsx, scene-ownership.json, editor* files)`,
    });

    const unguardedCallers = unguardedSaveEndpointCallers(srcDir);
    findings.push({
      ok: unguardedCallers.length === 0,
      label: "installSaveEndpoint calls gated behind import.meta.env.DEV",
      fix: `${unguardedCallers[0] ?? "src/main.tsx"} calls installSaveEndpoint without an import.meta.env.DEV guard — wrap it: if (import.meta.env.DEV) installSaveEndpoint(...); installSaveEndpoint itself now refuses production too, but the call site should stay honest`,
    });
  }

  if (!usesWorkspaceProtocol) {
    findings.push({
      ok: installedPackageVersion(dir, "@jgengine/core") !== null,
      label: "engine installed in node_modules",
      fix: "run bun install (or npm install)",
    });
  }

  if (existsSync(configPath)) {
    const configText = readFileSync(configPath, "utf8");
    const related: string[] = [configText];
    const modelsPath = join(dir, "src", "game", "models.ts");
    if (existsSync(modelsPath)) related.push(readFileSync(modelsPath, "utf8"));
    const assetsPath = join(dir, "src", "game", "assets.ts");
    if (existsSync(assetsPath)) related.push(readFileSync(assetsPath, "utf8"));
    findings.push({
      ok: /\baudio\s*:/.test(configText) || /\baudio\.(play|loop)\(/.test(readSourceText(join(dir, "src"))),
      label: "game has sound (declares audio cues)",
      fix: 'a silent game reads unfinished — declare cues as procedural SoundDef synth patches (no asset files needed) in defineGame({ audio: { sounds } }) and call ctx.game.audio.play(id) on accepted actions: build, hit, purchase, objective, win/lose',
    });
    const prototype = assessPrototypeLook(related);
    findings.push({
      ok: !prototype.isPrototype,
      label: "shipped look (models + cinematic lighting, not prototype boxes/flat)",
      fix: prototype.fix,
    });
  }

  return findings;
}

/** @internal */
export function runDoctor(argv: string[]): number {
  if (argv.includes("--workspace")) return runWorkspaceDoctor(argv);
  const dir = resolve(argv.find((arg) => !arg.startsWith("--")) ?? ".");
  const findings = diagnoseProject(dir);
  for (const finding of findings) {
    if (finding.ok) {
      console.log(`  ✓ ${finding.label}`);
    } else {
      console.log(`  ✗ ${finding.label}`);
      if (finding.fix !== undefined) console.log(`      fix: ${finding.fix}`);
    }
  }
  const failed = findings.filter((finding) => !finding.ok).length;
  console.log(failed === 0 ? "\ndoctor: all clear" : `\ndoctor: ${failed} problem(s) found`);
  return failed === 0 ? 0 : 1;
}

function readSourceText(srcDir: string): string {
  let text = "";
  const walk = (folder: string) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (/\.(tsx?|jsx?)$/.test(entry.name)) text += readFileSync(path, "utf8");
    }
  };
  if (existsSync(srcDir)) walk(srcDir);
  return text;
}
