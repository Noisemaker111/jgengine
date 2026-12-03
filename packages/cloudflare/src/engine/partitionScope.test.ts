import { describe, expect, test } from "bun:test";

import { createGameRuntime } from "@jgengine/core/runtime/gameRuntime";

import { createGameServerFunctions } from "./server";
import { engineTestBackend, invoke, row, seed, serverDoc } from "./testing";

function runtime() {
  return createGameRuntime({ gameId: "demo", save: "none", commands: {} });
}

function tickingRuntime() {
  return createGameRuntime({
    gameId: "demo",
    save: "none",
    commands: {},
    loop: { onTick: () => {} },
  });
}

describe("tickActiveServers scopes to the running partition", () => {
  test("ticks only running servers and never reads open/closed rows", async () => {
    const fns = createGameServerFunctions({ runtimes: [tickingRuntime()], auth: "anonymous" });
    const t = engineTestBackend({ runtime: fns });
    const [running, open, closed] = await seed(
      t,
      "jgGameServers",
      serverDoc({ _id: "srv:running", status: "running" }),
      serverDoc({ _id: "srv:open", status: "open" }),
      serverDoc({ _id: "srv:closed", status: "closed" }),
    );

    const { result, reads } = await invoke(t, fns.tickActiveServers, {});
    const { ticked, saved } = result as { ticked: number; saved: number };

    expect(ticked).toBe(1);
    expect(saved).toBe(0);
    expect(reads.has(running!._id)).toBe(true);
    expect(reads.has(open!._id)).toBe(false);
    expect(reads.has(closed!._id)).toBe(false);
    const tickedRow = (await row(t, running!._id))!;
    const openRow = (await row(t, open!._id))!;
    expect((tickedRow.tickAnchorMs as number) > (openRow.tickAnchorMs as number)).toBe(true);
  });

  test("a game with no onTick is never swept, so an idle world costs no read or write", async () => {
    const fns = createGameServerFunctions({ runtimes: [runtime()], auth: "anonymous" });
    const t = engineTestBackend({ runtime: fns });
    const [running] = await seed(t, "jgGameServers", serverDoc({ _id: "srv:idle", status: "running" }));
    const anchor = running!.tickAnchorMs;
    const updatedAt = running!.updatedAt;

    const { result, reads } = await invoke(t, fns.tickActiveServers, {});

    expect((result as { ticked: number }).ticked).toBe(0);
    expect(reads.has(running!._id)).toBe(false);
    const after = (await row(t, running!._id))!;
    expect(after.tickAnchorMs).toBe(anchor);
    expect(after.updatedAt).toBe(updatedAt);
  });

  test("one transaction ticks at most maxServersPerTick servers", async () => {
    const fns = createGameServerFunctions({
      runtimes: [tickingRuntime()],
      auth: "anonymous",
      maxServersPerTick: 2,
    });
    const t = engineTestBackend({ runtime: fns });
    for (let i = 0; i < 5; i += 1) {
      await seed(t, "jgGameServers", serverDoc({ _id: `srv:${i}`, status: "running" }));
    }

    const { result } = await invoke(t, fns.tickActiveServers, {});

    expect((result as { ticked: number }).ticked).toBe(2);
  });
});

describe("flushDirtyServers scopes to the dirty partition", () => {
  test("flushes only dirty servers and never reads clean rows", async () => {
    const fns = createGameServerFunctions({ runtimes: [runtime()], auth: "anonymous" });
    const t = engineTestBackend({ runtime: fns });
    const [dirty, clean] = await seed(
      t,
      "jgGameServers",
      serverDoc({ _id: "srv:dirty", dirtyAt: Date.now(), revision: 3 }),
      serverDoc({ _id: "srv:clean", dirtyAt: undefined }),
    );

    const { result, reads } = await invoke(t, fns.flushDirtyServers, {});

    expect((result as { saved: number }).saved).toBe(1);
    expect(reads.has(dirty!._id)).toBe(true);
    expect(reads.has(clean!._id)).toBe(false);
  });
});
