import { expect, test } from "bun:test";

import { bakeGeneratorVariants, runGenerator } from "@jgengine/core/generator/generator";
import { isScatterGeneratorItem, scatterGeneratorBase, scatterGeneratorVariantCount } from "@jgengine/core/scatter/scatterGenerator";

import { FLORA_GENERATOR, FLORA_SCHEMA } from "./flora";
import { scatterModels } from "./models";

const FLORA = [
  "palm", "tree", "tree2", "tree3", "pine", "pine2", "redwood",
  "meadowtree", "meadowtree2", "meadowtree3", "deadtree", "bush",
  "berrybush", "fern", "cycad", "fanpalm", "treefern", "bracken",
  "shrub", "jungletree", "youngtree", "grass", "flowers", "tallgrass",
  "plant", "mushroom",
];

test("Wildwire flora keeps its palette ids on bounded, shared machine meshes", () => {
  for (const id of FLORA) {
    const spec = scatterModels[id];
    if (!isScatterGeneratorItem(spec)) throw new Error(`No generator for ${id}`);
    expect(spec.generator).toBe(FLORA_GENERATOR.id);
    expect(spec.variants).toBeLessThanOrEqual(6);
    const variants = bakeGeneratorVariants(FLORA_GENERATOR, scatterGeneratorBase(spec, FLORA_SCHEMA), {
      count: scatterGeneratorVariantCount(spec),
      seed: id,
      explore: spec.explore ?? 0.3,
    });
    for (const variant of variants) {
      for (const { output: mesh } of variant.lods) {
        expect(mesh.triangles).toBeGreaterThan(0);
        expect(mesh.triangles).toBeLessThan(1600);
        expect(Object.keys(mesh.parts).length).toBeLessThanOrEqual(3);
        if (id === "grass" || id === "tallgrass") {
          for (const { positions } of Object.values(mesh.parts)) {
            expect(Math.max(...positions)).toBeLessThan(1.5);
          }
        }
      }
    }
  }
});

test("seeded machine growth replays the same mesh and never grows panels on a dead tree", () => {
  const spec = scatterModels["deadtree"];
  if (!isScatterGeneratorItem(spec)) throw new Error("No dead tree generator");
  const base = scatterGeneratorBase(spec, FLORA_SCHEMA);
  const dead = runGenerator(FLORA_GENERATOR, { ...base, seed: "snag" });
  expect(dead.parts.foil).toBeUndefined();
  expect(dead.parts.glow).toBeUndefined();
  expect(dead).toEqual(runGenerator(FLORA_GENERATOR, { ...base, seed: "snag" }));
});
