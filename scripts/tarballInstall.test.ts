import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { basename, dirname, join } from "node:path";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { distStalenessForPackageDir } from "./distStaleness";
import { npmNameOfFolder } from "./packageNames";
import {
  computeExposedSubpaths,
  isForbiddenSubpath,
  packageDir,
  publishedPackages,
  readPublishedManifest,
} from "./exportManifest";

// Packing a dist older than its source tests an earlier tree, not this one: CI builds right
// before this file, and a local run without a fresh `bun run build` skips it.
const built = publishedPackages.every((pkg) => distStalenessForPackageDir(packageDir(pkg)) === null);

// `npm pack` does real filesystem + gzip work whose wall-time scales with
// machine load. Packing each package once per case (as this suite used to)
// flaked past Bun's default 5s timeout under contention and could hang past a
// command guard with no streamed output (issue #1504). Pack every published
// package exactly once into a shared cache dir and reuse the tarball — both the
// packed-file inventory and the clean-consumer extractions read from it.
const PACK_ALL_TIMEOUT_MS = 300_000;

interface PackEntry {
  path: string;
}

interface PackedArtifact {
  /** Absolute path to the produced `.tgz` inside the shared cache dir. */
  tgz: string;
  /** Normalized (`/`-separated) paths the tarball would ship. */
  files: string[];
}

let packCacheDir: string | undefined;
let extractSeq = 0;
const packedArtifacts = new Map<string, PackedArtifact>();

/** Pack `pkg` once (real tarball + file list) and memoize it for every case. */
function packOnce(pkg: (typeof publishedPackages)[number]): PackedArtifact {
  const cached = packedArtifacts.get(pkg);
  if (cached !== undefined) return cached;
  if (packCacheDir === undefined) throw new Error("pack cache dir not initialized");
  const out = execFileSync("npm", ["pack", "--pack-destination", packCacheDir, "--json"], {
    cwd: packageDir(pkg),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    timeout: 120_000,
  });
  const entry = (JSON.parse(out) as Array<{ filename: string; files: PackEntry[] }>)[0];
  if (entry === undefined) throw new Error(`npm pack printed no entry for ${pkg}`);
  const artifact: PackedArtifact = {
    tgz: join(packCacheDir, entry.filename),
    files: entry.files.map((f) => f.path.replaceAll("\\", "/")),
  };
  packedArtifacts.set(pkg, artifact);
  return artifact;
}

if (built) {
  beforeAll(() => {
    packCacheDir = mkdtempSync(join(tmpdir(), "jgengine-pack-cache-"));
    for (const pkg of publishedPackages) packOnce(pkg);
  }, PACK_ALL_TIMEOUT_MS);

  afterAll(() => {
    if (packCacheDir !== undefined) rmSync(packCacheDir, { recursive: true, force: true });
  });
}

function packedFiles(pkg: (typeof publishedPackages)[number]): string[] {
  return packOnce(pkg).files;
}

function explicitExportTargets(pkg: (typeof publishedPackages)[number]): string[] {
  const exportsMap = readPublishedManifest(pkg).exports ?? {};
  const targets: string[] = [];
  for (const [key, value] of Object.entries(exportsMap)) {
    if (key.includes("*")) continue;
    const record = value as Record<string, unknown>;
    const target = record["default"] ?? record["types"];
    if (typeof target === "string") targets.push(target.replace(/^\.\//, ""));
  }
  return targets;
}

describe.if(built)("published tarball contents", () => {
  test.each(publishedPackages)("@jgengine/%s ships dist but never a test fixture or spec", (pkg) => {
    const files = packedFiles(pkg);
    expect(files.some((f) => f.startsWith("dist/"))).toBe(true);
    const leaked = files.filter((f) => isForbiddenSubpath(f.replace(/^dist\//, "").replace(/\.js$|\.d\.ts$/, "")));
    expect({ pkg, leaked }).toEqual({ pkg, leaked: [] });
    for (const target of explicitExportTargets(pkg)) {
      expect(files).toContain(target);
    }
  });
});

function installTarballs(packages: readonly (typeof publishedPackages)[number][]): { consumer: string; scope: string } {
  if (packCacheDir === undefined) throw new Error("pack cache dir not initialized");
  const work = mkdtempSync(join(tmpdir(), "jgengine-tarballs-"));
  const scope = join(work, "consumer", "node_modules", "@jgengine");
  mkdirSync(scope, { recursive: true });
  const modules = join(work, "consumer", "node_modules");
  for (const pkg of packages) {
    // Reuse the tarball packed once in beforeAll instead of re-packing per case.
    const { tgz } = packOnce(pkg);
    const extractName = `extract-${pkg}-${extractSeq++}`;
    const extractDir = join(packCacheDir, extractName);
    mkdirSync(extractDir, { recursive: true });
    // Extract from the cache dir with colon-free relative paths. Passing an
    // absolute archive path (`C:\…\pkg.tgz`) makes GNU tar read the drive letter
    // as a remote host ("Cannot connect to C: resolve failed") on Windows; a
    // bare basename plus a relative `-C` dir extracts identically on GNU tar,
    // bsdtar, and Linux.
    execFileSync("tar", ["-xzf", basename(tgz), "-C", extractName], { cwd: packCacheDir, timeout: 60_000 });
    // Each package lands under its npm name, which can differ from its folder.
    const name = npmNameOfFolder(pkg);
    const destination = name.startsWith("@jgengine/") ? join(modules, ...name.split("/")) : join(scope, pkg);
    renameSync(join(extractDir, "package"), destination);
  }
  return { consumer: join(work, "consumer"), scope };
}

describe.if(built)("clean-consumer resolution of the real tarball (zero-dep packages, offline)", () => {
  test("@jgengine/core resolves its public entry but not its build-excluded test fixtures", () => {
    const { consumer } = installTarballs(["core"]);
    try {
      const script = [
        "import { VERSION } from '@jgengine/core';",
        "import { createEffectSystem } from '@jgengine/core/combat/effects';",
        "import { leveling } from '@jgengine/core/progression/leveling';",
        "import { applyStatPoolDelta, createStatPool } from '@jgengine/core/stats/statPool';",
        "import { createMagazine } from '@jgengine/core/combat/magazine';",
        "import { createStats } from '@jgengine/core/stats/statModifiers';",
        "import { planSolidRoute } from '@jgengine/core/nav/solidRoute';",
        "import { createNavGrid, findPathResult } from '@jgengine/core/nav/navGrid';",
        "if (typeof VERSION !== 'string') throw new Error('VERSION not exported');",
        "const navBounds = { minX: -2, maxX: 10, minZ: -4, maxZ: 4 };",
        "const route = planSolidRoute([0,0,0], [8,0,0], { bounds: navBounds, cellSize: 0.5, obstaclesInBounds: () => [{ position: [4,1,0], halfExtents: [0.1,1,2] }] });",
        "if (route.status !== 'path' || route.waypoints.length < 3 || route.waypoints.at(-1)[0] !== 8) throw new Error('packaged collision route failed');",
        "if (findPathResult(createNavGrid({ bounds: navBounds, cellSize: 1 }), [0,0], [8,0], { maxNodes: 0 }).status !== 'budget') throw new Error('packaged bounded grid failed');",
        "const exactBudget = findPathResult(createNavGrid({ bounds: navBounds, cellSize: 1 }), [0.5,0.5], [1.5,0.5], { maxNodes: 1 });",
        "if (exactBudget.status !== 'path' || exactBudget.visited !== 1) throw new Error('packaged exact expansion budget failed');",
        "import { validateContentReferences, validateContentProgression } from '@jgengine/core/game/contentValidation';",
        "import { validateRecipeCatalog } from '@jgengine/core/crafting/recipeCatalog';",
        "const references = validateContentReferences([{ kind: 'card', id: 'relay', path: '/cards/relay' }], [{ kind: 'card', id: 'typo', path: '/deck/0', contentId: 'starter' }]);",
        "if (references[0]?.path !== '/deck/0' || !references[0]?.repair) throw new Error('located content reference validation failed');",
        "const sources = validateContentProgression({ initial: ['wire'], rules: [{ id: 'tank', path: '/refits/tank', requires: ['wire', 'seals'], provides: ['air'] }], required: [{ id: 'air', path: '/exit', contentId: 'exit' }], closedWorld: true });",
        "if (!sources.issues.some(issue => issue.code === 'blocked-rule' && issue.severity === 'error')) throw new Error('unavailable content passed');",
        "const recipes = [{ id: 'sealed-tank', inputs: [{ itemId: 'wire', count: 1 }], outputs: [] }];",
        "if (validateRecipeCatalog(recipes, { hasReference: (_, id) => id === 'wire' }).length !== 0) throw new Error('custom benefit recipe failed');",
        "if (validateRecipeCatalog([{ ...recipes[0], inputs: [{ itemId: 'wire', count: -1 }] }])[0]?.code !== 'invalid-count') throw new Error('invalid recipe passed');",
        "const resources = { rover: { energy: createStatPool({ current: 8, max: 10 }) } };",
        "const access = { get: (owner, stat) => resources[owner]?.[stat] ?? null, set: (owner, stat, next) => { resources[owner][stat] = next; } };",
        "const changed = applyStatPoolDelta(access, 'rover', 'energy', -3);",
        "if (changed.status !== 'ok' || resources.rover.energy.current !== 5) throw new Error('portable stat pool failed');",
        "const magazine = createMagazine({ capacity: 4, reloadMs: 100, reserve: 8 });",
        "magazine.fire(2);",
        "const magazineCopy = createMagazine({ capacity: 4, reloadMs: 100, reserve: 0, loaded: 0 });",
        "if (!magazineCopy.restore(JSON.parse(JSON.stringify(magazine.snapshot()))) || magazineCopy.loaded() !== 2) throw new Error('magazine snapshot failed');",
        "const stats = createStats({ speed: 10 });",
        "stats.addSource('boost', { speed: { add: 2 } });",
        "const statsCopy = createStats({ speed: 0 });",
        "statsCopy.restore(JSON.parse(JSON.stringify(stats.snapshot())));",
        "if (statsCopy.get('speed') !== 12) throw new Error('stats snapshot failed');",
        "const effects = createEffectSystem({ resolveReceive: () => ({ damage: { order: ['energy'] } }), statPools: access, getStat: () => null, spatial: { inRadius: () => [], hasLineOfSight: () => true, positionOf: () => undefined } });",
        "const applied = effects.applyEffect({ from: 'hazard', to: 'rover', effect: 'damage', via: { amount: 2 } });",
        "if (applied[0]?.applied[0]?.delta !== -2 || resources.rover.energy.current !== 3) throw new Error('portable effects failed');",
        "const progress = { player: { xp: { current: 0, max: 100 }, level: { current: 1, max: 10 } } };",
        "const levelAccess = { get: (owner, stat) => progress[owner]?.[stat] ?? null, set: (owner, stat, patch) => { progress[owner][stat] = { ...progress[owner][stat], ...patch }; } };",
        "const levels = [];",
        "const gained = leveling({ xpForLevel: { kind: 'const', value: 100 }, maxLevel: 10 }).grantXp(levelAccess, 'player', 250, (level) => levels.push(level));",
        "if (gained !== 2 || progress.player.level.current !== 3 || progress.player.xp.current !== 50 || levels.join(',') !== '2,3') throw new Error('portable leveling failed');",
        "const { createWeaponRuntime } = await import('@jgengine/core/combat');",
        "const weapon = createWeaponRuntime({ cadenceMs: 0, resolveHits: () => [{ id: 'e1' }], damageFor: (h) => ({ channel: 'kinetic', impact: 7, target: h.id }) });",
        "const shot = weapon.fire(null);",
        "if (shot.status !== 'fired' || shot.resolutions[0]?.impact !== 7) throw new Error('portable weapon runtime failed');",
        "let blocked = false;",
        "try { await import('@jgengine/core/testFixtures'); } catch { blocked = true; }",
        "if (!blocked) throw new Error('testFixtures was importable from the tarball');",
        "console.log('ok');",
      ].join("\n");
      const out = execFileSync("node", ["--input-type=module", "-e", script], {
        cwd: consumer,
        encoding: "utf8",
        timeout: 60_000,
      });
      expect(out.trim()).toBe("ok");
    } finally {
      rmSync(join(consumer, ".."), { recursive: true, force: true });
    }
  }, 180_000);

  test("@jgengine/rapier resolves its public entry, wildcard rejects unknown subpaths", () => {
    // rapier declares @jgengine/core as a dependency and imports its shape helpers at runtime.
    const { consumer } = installTarballs(["core", "rapier"]);
    try {
      const script = [
        "const module = await import('@jgengine/rapier');",
        "if (typeof module.createRapierBackend !== 'function') throw new Error('Rapier backend export missing');",
        "let blocked = false;",
        "try { await import('@jgengine/rapier/testFixtures'); } catch { blocked = true; }",
        "if (!blocked) throw new Error('unknown subpath resolved');",
        "console.log('ok');",
      ].join("\n");
      const out = execFileSync("node", ["--input-type=module", "-e", script], {
        cwd: consumer,
        encoding: "utf8",
        timeout: 60_000,
      });
      expect(out.trim()).toBe("ok");
    } finally {
      rmSync(join(consumer, ".."), { recursive: true, force: true });
    }
  }, 120_000);

  test("portable marker source and engine minimap resolve together from real tarballs", () => {
    const { consumer } = installTarballs(["core"]);
    try {
      const script = [
        "import { createMarkerSource } from '@jgengine/core/map/markers';",
        "import { Minimap } from '@jgengine/core/map/map.view';",
        "const units = [{ id: 'u1', x: 2, z: 4 }];",
        "const markers = createMarkerSource({ getSnapshot: () => units, project: (unit) => ({ id: unit.id, position: [unit.x, 0, unit.z] }) });",
        "if (markers.getSnapshot()[0]?.id !== 'u1') throw new Error('portable marker source failed');",
        "if (typeof Minimap !== 'function') throw new Error('Minimap export failed');",
        "console.log('ok');",
      ].join("\n");
      const out = execFileSync("node", ["--input-type=module", "-e", script], {
        cwd: consumer,
        encoding: "utf8",
        timeout: 60_000,
      });
      expect(out.trim()).toBe("ok");
    } finally {
      rmSync(join(consumer, ".."), { recursive: true, force: true });
    }
  }, 120_000);

  test("the editor root exposes headless helpers to native Node ESM without loading CSS", () => {
    const { consumer } = installTarballs(["core", "assets", "ws", "navbake", "editor"]);
    try {
      for (const [pkg, dependency] of [["core", "three"], ["core", "three-stdlib"], ["navbake", "recast-navigation"]] as const) {
        symlinkSync(join(packageDir(pkg), "node_modules", dependency), join(consumer, "node_modules", dependency), "junction");
      }
      const script = [
        "import { createEditorHost } from '@jgengine/editor';",
        "if (typeof createEditorHost !== 'function') throw new Error('editor root helper not exported');",
        "console.log('ok');",
      ].join("\n");
      const out = execFileSync("node", ["--input-type=module", "-e", script], { cwd: consumer, encoding: "utf8", timeout: 60_000 });
      expect(out.trim()).toBe("ok");
    } finally {
      rmSync(join(consumer, ".."), { recursive: true, force: true });
    }
  }, 120_000);

  test("material assets, native inventory, slot rendering and authoring resolve from coordinated tarballs", () => {
    const { consumer } = installTarballs(["core", "assets", "ws", "editor"]);
    try {
      for (const peer of ["three"]) {
        const target = join(consumer, "node_modules", peer);
        mkdirSync(dirname(target), { recursive: true });
        symlinkSync(join(packageDir("core"), "node_modules", peer), target, "junction");
      }
      const script = [
        "import * as THREE from 'three';",
        "import { createMaterialTemplate, validateMaterialAsset } from '@jgengine/core/material/materialAsset';",
        "import { createEditorSession } from '@jgengine/core/editor/commands';",
        "import { createEmptyEditorDocument, importEditorDocumentJson } from '@jgengine/core/editor/document';",
        "import { modelWithAuthoredMaterials } from '@jgengine/core/editor/materialAuthoring';",
        "import { inspectGltfMaterials } from '@jgengine/assets/gltfMaterials';",
        "import { applyMaterialAssignments, inspectModelMaterialSlots, materialResourceMetrics } from '@jgengine/core/material/materialAsset.draw';",
        "import { cloneModelScene, disposeModelScene } from '@jgengine/core/model/modelRender.draw';",
        "import { materialControlGroups } from '@jgengine/editor/materialControls';",
        "const wool = createMaterialTemplate('wool', 'game/wool', 'Original upholstery');",
        "if (validateMaterialAsset(wool).some(issue => issue.severity === 'error')) throw new Error('packaged material schema failed');",
        "if (materialControlGroups('fabric').length !== 6) throw new Error('six authoring groups missing');",
        "const source = new THREE.Group();",
        "const skin = new THREE.MeshStandardMaterial({name:'Skin',color:'#b98667'});",
        "const cloth = new THREE.MeshStandardMaterial({name:'Clothing',roughness:0.42});",
        "const mesh = new THREE.Mesh(new THREE.BoxGeometry(), [skin,cloth]); mesh.name = 'Hero'; source.add(mesh);",
        "const instance = cloneModelScene(source);",
        "const slots = inspectModelMaterialSlots(instance);",
        "if (slots.length !== 2 || slots[1].slot !== 'Clothing' || slots[1].slotIndex !== 1) throw new Error('loaded slot discovery failed');",
        "const before = instance.children[0].material[0];",
        "const authoring = createEditorSession({...createEmptyEditorDocument(),materialAssets:[wool],markers:[{id:'hero',kind:'prop',position:{x:0,y:0,z:0}}]});",
        "if (!authoring.transaction([{type:'assignMaterialAsset',ids:['hero'],materialId:wool.id,selector:{mesh:'Hero',slot:'Clothing',slotIndex:1}}]).ok) throw new Error('packaged editor assignment failed');",
        "const saved = authoring.exportJson(); authoring.dispatch({type:'undo'}); authoring.dispatch({type:'redo'});",
        "if (authoring.exportJson() !== saved) throw new Error('packaged editor history round trip failed');",
        "const reopened = modelWithAuthoredMaterials({url:'/hero.glb'},importEditorDocumentJson(saved),'hero');",
        "applyMaterialAssignments(instance,reopened.materialAssets,reopened.materialAssignments);",
        "if (instance.children[0].material[0] !== before) throw new Error('omitted slot override replaced imported skin');",
        "const changed = instance.children[0].material[1];",
        "if (!changed.isMeshPhysicalMaterial || changed.sheen !== wool.surface.sheen || changed.roughness !== wool.surface.roughness || cloth.roughness !== 0.42) throw new Error('packaged physical slot rendering failed');",
        "const inventory = inspectGltfMaterials({asset:{version:'2.0',copyright:'Original artist'},materials:[{name:'Skin'},{name:'Clothing'}],meshes:[{name:'Hero',primitives:[{material:0,attributes:{POSITION:0}},{material:1,attributes:{POSITION:0}}]}]},'game/hero');",
        "if (inventory.slots.length !== 2 || inventory.materials[1].id !== 'game/hero/material/1' || inventory.copyright !== 'Original artist') throw new Error('packaged native material inventory failed');",
        "if (materialResourceMetrics([changed]).physicalMaterials !== 1) throw new Error('packaged material accounting failed');",
        "disposeModelScene(instance); skin.dispose(); cloth.dispose(); mesh.geometry.dispose();",
        "console.log('ok');",
      ].join("\n");
      const out = execFileSync("node", ["--input-type=module", "-e", script], { cwd: consumer, encoding: "utf8", timeout: 60_000 });
      expect(out.trim()).toBe("ok");
    } finally {
      rmSync(join(consumer, ".."), { recursive: true, force: true });
    }
  }, 120_000);
});

test.if(built)("node test fixtures exist in source but are build-excluded", () => {
  expect(existsSync(join(packageDir("node"), "src", "testFixtures.ts"))).toBe(true);
  expect(computeExposedSubpaths("node")).not.toContain("./testFixtures");
  const distFixtures = readdirSync(join(packageDir("node"), "dist")).filter((f) => f.includes("testFixtures"));
  expect(distFixtures).toEqual([]);
});
