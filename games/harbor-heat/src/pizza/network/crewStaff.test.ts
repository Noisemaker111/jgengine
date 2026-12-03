import { expect, test } from "bun:test";
import { contextModels } from "@jgengine/core/model/resolveModel";
import { createGameContext, type GameContext } from "@jgengine/core/runtime/gameContext";
import { memoryWorldStore } from "@jgengine/core/runtime/hostedWorldSession";
import type { WorldSyncFrame } from "@jgengine/core/runtime/transport";
import { createWorldMirror } from "@jgengine/core/runtime/worldMirror";
import { startPizzaRoom } from "../../../server/startPizzaRoom";
import { makePizzaGame } from "../game.config";
import { location, PIZZA_ROOM_INTENTS, screenStore, shopStore, staffView } from "../runtime";
import { dialPizzaRoom } from "./dialPizzaRoom";
import { PIZZA_GAME_ID } from "./room";

test("over TCP, crew can read the rota but only seat one can hire and schedule; the signed card survives reopening", async () => {
  const roomId = "crew-timecards";
  const store = memoryWorldStore();
  const playable = makePizzaGame("host");
  const client = makePizzaGame("client");
  const { game } = playable;
  const [x, , z] = location("pizza-staff-book")!;
  const options = {
    roomId, store, intentCommands: PIZZA_ROOM_INTENTS, autoTick: false,
    authorizeSeat: ({ userId, token }: { userId: string; token: string }) => token === `test-timecard-${userId}`,
    world: { content: playable.content, models: contextModels(playable), game: { ...game, loop: {
      ...game.loop,
      onInit(ctx: GameContext) {
        game.loop.onInit?.(ctx);
        shopStore.write(ctx, { ...shopStore.read(ctx), delivered: 5, cash: 9_000 });
      },
      onNewPlayer(ctx: GameContext, player?: Parameters<NonNullable<typeof game.loop.onNewPlayer>>[1]) {
        game.loop.onNewPlayer?.(ctx, player);
        if (player === undefined) return;
        const px = x + (player.userId === "seat1" ? 1.25 : -1.25);
        ctx.scene.entity.setPose(player.userId, { position: [px, ctx.world.groundHeightAt(px, z), z], rotationY: 0 });
      },
    } } },
  };
  let host = await startPizzaRoom(options);
  const connections: (() => void)[] = [];
  async function join(userId: string, isNew: boolean) {
    const wire = dialPizzaRoom({ endpoint: host.endpoint, roomId, userId, token: `test-timecard-${userId}` });
    connections.push(wire.close);
    const ctx = createGameContext({ definition: client.game, content: client.content, player: { userId, isNew } });
    client.game.loop.onInit?.(ctx);
    client.game.loop.onNewPlayer?.(ctx);
    connections.push(() => client.game.loop.onDispose?.(ctx));
    const mirror = createWorldMirror({ hydrate: snapshot => ctx.hydrate(snapshot) });
    const transport = wire.session.backend.transport;
    expect(await transport.joinServer({ gameId: PIZZA_GAME_ID })).toMatchObject({ ok: true, isNew });
    connections.push(wire.session.backend.feeds!.subscribeServer(roomId, (view) => {
      if (view === null) return;
      const frame = view.serverState as WorldSyncFrame;
      if (frame.kind === "baseline") mirror.applyBaseline(frame.revision, frame.snapshot);
      else mirror.applyDiff(frame.diff);
    }));
    const act = async (command: string, input: object = {}) => {
      expect(await transport.runCommand({ serverId: roomId, command, input })).toEqual({ ok: true });
    };
    return { ctx, act, view: () => screenStore.read(ctx), staff: () => staffView(ctx).workers };
  }
  const until = async (predicate: () => boolean, reason: string) => {
    const limit = performance.now() + 2_000;
    while (!predicate()) {
      if (performance.now() >= limit) throw new Error(reason);
      await Bun.sleep(10);
    }
  };
  try {
    const [owner, cook] = await Promise.all([join("seat1", true), join("seat2", true)]);
    await until(() => owner.view().screen === "play" && cook.view().screen === "play", "both crew see the shop");
    const row = { candidateId: "orin-bell", blocks: ["opening", "rush", "close"] };
    await cook.act("pizza.staff.open");
    await until(() => cook.view().screen === "staff", "crew can read the book");
    expect(owner.view().screen).toBe("play");
    await cook.act("pizza.staff.change", { kind: "hire", ...row });
    await until(() => cook.view().message.includes("owner"), "host rejects a non-owner's hire");
    expect(cook.staff()).toEqual([]);
    expect(shopStore.read(owner.ctx).cash).toBe(9_000);
    await owner.act("pizza.staff.open");
    await owner.act("pizza.staff.change", { kind: "hire", ...row });
    await until(() => cook.staff().length === 1 && owner.staff().length === 1, "the crew receives the signed timecard");
    expect(shopStore.read(owner.ctx).cash).toBe(8_250);
    expect(owner.ctx.scene.entity.get("staff:orin-bell")?.role).toBe("npc");
    await cook.act("pizza.staff.change", { kind: "schedule", ...row, blocks: [] });
    expect(owner.staff()[0]?.blocks).toEqual(row.blocks);
    await owner.act("pizza.staff.change", { kind: "schedule", ...row, blocks: [] });
    await until(() => owner.staff()[0]?.blocks.length === 0 && cook.staff()[0]?.blocks.length === 0, "the host publishes the new rota");
    expect(owner.ctx.scene.entity.get("staff:orin-bell")).toBeNull();
    for (const disconnect of connections.splice(0).reverse()) disconnect();
    await host.close();
    host = await startPizzaRoom(options);
    const reopened = await join("seat1", false);
    await until(() => reopened.staff().length === 1, "the same room restores the signed card");
    expect(reopened.staff()[0]).toMatchObject({ name: "Orin Bell", blocks: [], scheduled: false });
    expect(shopStore.read(reopened.ctx).cash).toBe(8_250);
  } finally {
    for (const disconnect of connections.reverse()) disconnect();
    await host.close();
  }
});
