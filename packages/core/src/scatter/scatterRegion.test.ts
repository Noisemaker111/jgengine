import { describe, expect, test } from "bun:test";

import type { EditorPath } from "../editor/types";
import { distanceToRing, pointInPolygon, polygonArea } from "../world/polygon";
import { flatField, noiseField } from "../terrain/terrain";
import {
  clearanceZonesFrom,
  DEFAULT_MARKER_CLEARANCE,
  resolveScatter,
  resolveScatterRegion,
  scatterRegionEstimate,
  scatterRegionFromPath,
  SCATTER_PATH_KIND,
  SCATTER_SCHEMA,
  type ScatterRegion,
} from "./scatterRegion";
import { parseParams } from "../generator/paramSchema";

const square: readonly [number, number][] = [
  [-10, -10],
  [10, -10],
  [10, 10],
  [-10, 10],
];

function region(overrides: Record<string, unknown> = {}, id = "r1"): ScatterRegion {
  const { seed, ...meta } = overrides;
  return {
    id,
    seed: typeof seed === "string" ? seed : "",
    polygon: square,
    params: parseParams(SCATTER_SCHEMA, { density: 0.25, minSpacing: 1, minScale: 0.8, maxScale: 1.2, ...meta }),
    avoid: [],
  };
}

describe("polygon geometry", () => {
  test("pointInPolygon distinguishes inside from outside", () => {
    expect(pointInPolygon(square, 0, 0)).toBe(true);
    expect(pointInPolygon(square, 50, 50)).toBe(false);
  });

  test("polygonArea matches the square", () => {
    expect(polygonArea(square)).toBeCloseTo(400);
  });

  test("distanceToRing is zero on the boundary and grows inward", () => {
    expect(distanceToRing(square, 10, 0)).toBeCloseTo(0);
    expect(distanceToRing(square, 0, 0)).toBeCloseTo(10);
  });
});

describe("resolveScatterRegion", () => {
  test("places instances inside the polygon, scaled by density", () => {
    const sparse = resolveScatterRegion(region({ density: 0.1 }));
    const dense = resolveScatterRegion(region({ density: 0.5 }));
    expect(sparse.length).toBeGreaterThan(0);
    expect(dense.length).toBeGreaterThan(sparse.length);
    for (const instance of dense) expect(pointInPolygon(square, instance.x, instance.z)).toBe(true);
  });

  test("is deterministic by seed and id", () => {
    const a = resolveScatterRegion(region({ seed: "oak" }));
    const b = resolveScatterRegion(region({ seed: "oak" }));
    expect(a.map((i) => [i.x, i.z, i.item])).toEqual(b.map((i) => [i.x, i.z, i.item]));
    const c = resolveScatterRegion(region({ seed: "pine" }));
    expect(c.map((i) => i.x)).not.toEqual(a.map((i) => i.x));
  });

  test("weighted palette mixes species and honors weights", () => {
    const instances = resolveScatterRegion(region({ density: 0.6, palette: [{ item: "tree", weight: 3 }, { item: "rock", weight: 1 }] }));
    const items = new Set(instances.map((i) => i.item));
    expect(items.has("tree")).toBe(true);
    const trees = instances.filter((i) => i.item === "tree").length;
    const rocks = instances.filter((i) => i.item === "rock").length;
    expect(trees).toBeGreaterThan(rocks);
  });

  test("grounds instances and rejects over-slope / out-of-height cells", () => {
    const terrain = noiseField({ amplitude: 6, frequency: 0.08 });
    const grounded = resolveScatterRegion(region({ density: 0.4 }), terrain);
    for (const instance of grounded) expect(instance.y).toBeCloseTo(terrain.sampleHeight(instance.x, instance.z));
    const masked = resolveScatterRegion(region({ density: 0.4, minHeight: 100 }), terrain);
    expect(masked.length).toBe(0);
  });

  test("edge falloff thins placements versus no falloff", () => {
    const full = resolveScatterRegion(region({ density: 0.5, edgeFalloff: 0 }));
    const feathered = resolveScatterRegion(region({ density: 0.5, edgeFalloff: 6 }));
    expect(feathered.length).toBeLessThan(full.length);
  });

  test("align to normal attaches a terrain normal", () => {
    const terrain = noiseField({ amplitude: 4, frequency: 0.1 });
    const instances = resolveScatterRegion(region({ density: 0.3, alignToNormal: true }), terrain);
    expect(instances[0]?.normal).toBeDefined();
  });
});

describe("scatter paths in a document", () => {
  function scatterPath(meta: Record<string, unknown>): EditorPath {
    return {
      id: "foliage_1",
      kind: SCATTER_PATH_KIND,
      points: [
        { x: -8, y: 0, z: -8 },
        { x: 8, y: 0, z: -8 },
        { x: 8, y: 0, z: 8 },
        { x: -8, y: 0, z: 8 },
      ],
      meta,
    };
  }

  test("a scatter path parses its meta against the scatter schema", () => {
    const parsed = scatterRegionFromPath(scatterPath({ density: 0.5, palette: [{ item: "pine", weight: 2 }], seed: "oak" }));
    expect(parsed?.params.density).toBe(0.5);
    expect(parsed?.params.palette[0]?.item).toBe("pine");
    expect(parsed?.params.minSpacing).toBe(1.5);
    expect(parsed?.seed).toBe("oak");
    expect(scatterRegionFromPath(scatterPath({}))?.seed).toBe("");
    expect(scatterRegionFromPath({ id: "p", kind: "road", points: [] })).toBeNull();
  });

  test("scatterRegionEstimate reports area and count", () => {
    const estimate = scatterRegionEstimate(scatterPath({ density: 0.25 }));
    expect(estimate.area).toBeCloseTo(256);
    expect(estimate.count).toBe(Math.floor(256 * 0.25));
  });

  test("resolveScatter walks every scatter path, ignoring other paths", () => {
    const doc = {
      version: 1 as const,
      markers: [],
      volumes: [],
      paths: [scatterPath({ density: 0.4, palette: [{ item: "bush", weight: 1 }] }), { id: "road_1", kind: "road", points: [{ x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }] }],
      annotations: [],
    };
    const instances = resolveScatter(doc, flatField());
    expect(instances.length).toBeGreaterThan(0);
    expect(instances.every((i) => i.item === "bush")).toBe(true);
    expect(scatterRegionFromPath(doc.paths[0]!)?.polygon.length).toBe(4);
  });
});

describe("clearance zones — scatter avoid", () => {
  const fullRegion = (meta: Record<string, unknown>): EditorPath => ({
    id: "field",
    kind: SCATTER_PATH_KIND,
    points: [
      [-20, -20],
      [20, -20],
      [20, 20],
      [-20, 20],
    ].map(([x, z]) => ({ x: x!, y: 0, z: z! })),
    meta,
  });

  test("a clearance-tagged marker auto-clears foliage around it", () => {
    const doc = {
      version: 1 as const,
      markers: [{ id: "spawn", kind: "player_spawn", position: { x: 0, y: 0, z: 0 } }],
      volumes: [],
      paths: [fullRegion({ density: 1, minSpacing: 1 })],
      annotations: [],
    };
    const instances = resolveScatter(doc, flatField());
    expect(instances.length).toBeGreaterThan(0);
    // The solid core (radius - feather = 3.5 - 2) is fully clear; the feather band thins softly.
    for (const i of instances) expect(Math.hypot(i.x, i.z)).toBeGreaterThan(1.4);
    // And placements within the full clearance are far sparser than an equal disc far from the spawn.
    const near = instances.filter((i) => Math.hypot(i.x, i.z) <= DEFAULT_MARKER_CLEARANCE).length;
    const far = instances.filter((i) => Math.hypot(i.x - 14, i.z - 14) <= DEFAULT_MARKER_CLEARANCE).length;
    expect(near).toBeLessThan(far);
  });

  test("autoAvoid:false lets foliage return over the spawn (manual only)", () => {
    const doc = {
      version: 1 as const,
      markers: [{ id: "spawn", kind: "player_spawn", position: { x: 0, y: 0, z: 0 } }],
      volumes: [],
      paths: [fullRegion({ density: 1, minSpacing: 1, autoAvoid: false })],
      annotations: [],
    };
    const near = resolveScatter(doc, flatField()).filter((i) => Math.hypot(i.x, i.z) < 2);
    expect(near.length).toBeGreaterThan(0);
  });

  test("options.autoAvoid=false disables auto globally; a manual avoid zone still clears", () => {
    const doc = {
      version: 1 as const,
      markers: [{ id: "spawn", kind: "player_spawn", position: { x: 0, y: 0, z: 0 } }],
      volumes: [],
      paths: [fullRegion({ density: 1, minSpacing: 1, avoid: [{ x: 10, z: 10, radius: 5 }] })],
      annotations: [],
    };
    const instances = resolveScatter(doc, flatField(), { autoAvoid: false });
    // spawn no longer clears (auto off), but the manual zone at (10,10) does.
    expect(instances.some((i) => Math.hypot(i.x, i.z) < 2)).toBe(true);
    expect(instances.every((i) => Math.hypot(i.x - 10, i.z - 10) > 4)).toBe(true);
  });

  test("clearanceZonesFrom scopes by ids and by kinds", () => {
    const doc = {
      version: 1 as const,
      markers: [
        { id: "spawn", kind: "player_spawn", position: { x: 0, y: 0, z: 0 } },
        { id: "prop", kind: "prop", position: { x: 5, y: 0, z: 5 }, meta: { clearance: 4 } },
      ],
      volumes: [],
      paths: [],
      annotations: [],
    };
    // Default kinds: spawn auto-clears, prop clears via its explicit tag.
    expect(clearanceZonesFrom(doc).length).toBe(2);
    // Scoped to ids: only the prop.
    const scoped = clearanceZonesFrom(doc, { ids: ["prop"] });
    expect(scoped.length).toBe(1);
    expect(scoped[0]!.x).toBe(5);
    // Kind filter excluding spawns: only the tagged prop remains.
    expect(clearanceZonesFrom(doc, { kinds: [] }).length).toBe(1);
  });

  test("a glade tagged flatten: false clears foliage but is left out of the ground-levelling discs", () => {
    const doc = {
      version: 1 as const,
      markers: [{ id: "glade", kind: "creature_spawn", position: { x: 0, y: 0, z: 0 }, meta: { clearance: 6, flatten: false } }],
      volumes: [],
      paths: [fullRegion({ density: 1, minSpacing: 1 })],
      annotations: [],
    };
    expect(clearanceZonesFrom(doc).length).toBe(1);
    expect(clearanceZonesFrom(doc, { forGround: true })).toEqual([]);
    const instances = resolveScatter(doc, flatField());
    expect(instances.every((i) => Math.hypot(i.x, i.z) > 4)).toBe(true);
  });
});

describe("path corridor clearance", () => {
  test("a non-scatter path clears a clean straight corridor of foliage", () => {
    const doc = {
      version: 1 as const,
      markers: [],
      volumes: [],
      paths: [
        { id: "road", kind: "route", points: [{ x: -20, y: 0, z: 0 }, { x: 20, y: 0, z: 0 }], width: 4, meta: { clearance: 2 } },
        {
          id: "field",
          kind: SCATTER_PATH_KIND,
          points: [
            { x: -20, y: 0, z: -20 },
            { x: 20, y: 0, z: -20 },
            { x: 20, y: 0, z: 20 },
            { x: -20, y: 0, z: 20 },
          ],
          meta: { density: 1, minSpacing: 1 },
        },
      ],
      annotations: [],
    };
    const instances = resolveScatter(doc, flatField());
    expect(instances.length).toBeGreaterThan(0);
    // Corridor half-width = 4/2 + 2 = 4; nothing lands within the solid core (halfWidth - feather 2 = 2) of z=0.
    const inCore = instances.filter((i) => Math.abs(i.x) <= 18 && Math.abs(i.z) < 1.9);
    expect(inCore.length).toBe(0);
    // Foliage still fills away from the corridor.
    expect(instances.some((i) => Math.abs(i.z) > 8)).toBe(true);
  });
});

describe("scatter region clearance", () => {
  const field = (id: string, meta: Record<string, unknown>): EditorPath => ({
    id,
    kind: SCATTER_PATH_KIND,
    points: [
      { x: -30, y: 0, z: -30 },
      { x: 30, y: 0, z: -30 },
      { x: 30, y: 0, z: 30 },
      { x: -30, y: 0, z: 30 },
    ],
    meta,
  });
  const doc = (paths: EditorPath[]) => ({ version: 1 as const, markers: [], volumes: [], paths, annotations: [] });

  test("a clearing region keeps other regions out of each placement's footprint", () => {
    const boulders = field("boulders", { density: 0.004, minSpacing: 10, palette: [{ item: "boulder", weight: 1 }], clearance: 3, minScale: 1, maxScale: 1, seed: "b" });
    const palms = field("palms", { density: 0.3, minSpacing: 1, palette: [{ item: "palm", weight: 1 }], seed: "p" });
    const instances = resolveScatter(doc([palms, boulders]), flatField());
    const rocks = instances.filter((i) => i.item === "boulder");
    const trees = instances.filter((i) => i.item === "palm");
    expect(rocks.length).toBeGreaterThan(0);
    expect(trees.length).toBeGreaterThan(0);
    for (const rock of rocks) expect(trees.some((tree) => Math.hypot(tree.x - rock.x, tree.z - rock.z) < 3)).toBe(false);
    // Document order is kept: the palms layer still comes first.
    expect(instances[0]?.item).toBe("palm");
    const unclear = resolveScatter(doc([palms, field("boulders", { density: 0.004, minSpacing: 10, palette: [{ item: "boulder", weight: 1 }], minScale: 1, maxScale: 1, seed: "b" })]), flatField());
    expect(unclear.filter((i) => i.item === "palm").length).toBeGreaterThan(trees.length);
  });

  test("a region with autoAvoid off ignores clearings", () => {
    const boulders = field("boulders", { density: 0.004, minSpacing: 10, palette: [{ item: "boulder", weight: 1 }], clearance: 3, seed: "b" });
    const free = field("free", { density: 0.3, minSpacing: 1, palette: [{ item: "palm", weight: 1 }], seed: "p", autoAvoid: false });
    const alone = resolveScatter(doc([free]), flatField()).length;
    const withRocks = resolveScatter(doc([free, boulders]), flatField()).filter((i) => i.item === "palm").length;
    expect(withRocks).toBe(alone);
  });
});

describe("resolveScatter sharing", () => {
  test("the renderer and gameplay get one placement list for one document and ground", () => {
    const doc = { markers: [], volumes: [], paths: [{ id: "f", kind: "scatter", points: [{ x: 0, y: 0, z: 0 }, { x: 20, y: 0, z: 0 }, { x: 20, y: 0, z: 20 }, { x: 0, y: 0, z: 20 }], meta: { density: 0.2, seed: "s" } }] };
    const ground = flatField();
    expect(resolveScatter(doc, ground)).toBe(resolveScatter(doc, ground));
    expect(resolveScatter(doc, ground, { autoAvoid: false })).not.toBe(resolveScatter(doc, ground));
  });
});

test("an island-sized field grows its chunks so it never splits past the chunk budget", async () => {
  const { scatterChunkSize } = await import("./InstancedScatter.draw");
  const small = [{ x: 0, z: 0 }, { x: 100, z: 100 }];
  expect(scatterChunkSize(small, 24, 400)).toBe(24);
  const island = [{ x: -1000, z: -800 }, { x: 1000, z: 800 }];
  const edge = scatterChunkSize(island, 24, 400);
  expect(Math.ceil(2000 / edge) * Math.ceil(1600 / edge)).toBeLessThanOrEqual(441);
  expect(edge).toBeGreaterThan(24);
});

test("a field over its instance budget thins evenly instead of dropping the regions listed last", async () => {
  const { capScatterInstances } = await import("./InstancedScatter.draw");
  const field = Array.from({ length: 1000 }, (_, i) => ({ region: i < 500 ? "north" : "south", i }));
  const kept = capScatterInstances(field, 100);
  expect(kept).toHaveLength(100);
  expect(kept.filter((instance) => instance.region === "south")).toHaveLength(50);
  expect(capScatterInstances(field, 2000)).toBe(field);
});

test("hiding a placement rebuilds only the chunk it stood in", async () => {
  const { hideScatterPlacements, scatterBatchInstances } = await import("./InstancedScatter.draw");
  const at = (id: string, x: number) => ({ id, item: "tree", x, y: 0, z: 0, rotationY: 0, scale: 1 });
  const batches = scatterBatchInstances([at("a", 1), at("b", 2), at("c", 100)] as never, 24);
  const shown = hideScatterPlacements(batches, new Set(["a"]));
  expect(shown).toHaveLength(2);
  expect(shown.find((batch) => batch.instances.some((instance) => instance.id === "c"))).toBe(batches.find((batch) => batch.instances.some((instance) => instance.id === "c")));
  expect(shown.flatMap((batch) => batch.instances.map((instance) => instance.id)).sort()).toEqual(["b", "c"]);
});
