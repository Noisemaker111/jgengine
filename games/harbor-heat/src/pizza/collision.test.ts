import { expect, test } from "bun:test";
import { createPlaySession } from "@jgengine/core/play/playSession";
import { game } from "./game.config";

test("loading boardwalk models cannot turn the serving aisle into a wall", () => {
  const { ctx } = createPlaySession(game);
  try {
    const tree = "d03_obj_palm_tall_131";
    const bench = "d03_obj_bench_141";
    expect(ctx.scene.object.get(tree)?.catalogId).toBe("obj_palm_tall");
    expect(ctx.scene.object.get(bench)?.catalogId).toBe("obj_bench");
    expect(ctx.scene.object.collidersOf(tree)?.body?.shape).toMatchObject({ kind: "aabb", halfExtents: [1, 4, 1] });
    const loadedBounds = { min: [-5, 0, -5], max: [5, 8, 5] } as const;
    ctx.scene.object.reportBounds("obj_palm_tall", loadedBounds);
    ctx.scene.object.reportBounds("obj_bench", loadedBounds);
    expect(ctx.scene.object.collidersOf(tree)?.body?.shape).toMatchObject({ kind: "aabb", halfExtents: [1, 4, 1] });
    expect(ctx.scene.object.collidersOf(bench)).toEqual({});
    expect(ctx.scene.object.collidersOf("pizza-oven-fixture")?.body?.blocks).toBe(true);
  } finally {
    game.loop.onDispose(ctx);
  }
});
