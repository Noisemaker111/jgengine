import { expect, test } from "bun:test";
import { contextModels } from "@jgengine/core/model/resolveModel";
import { playerMovementHeading } from "@jgengine/core/movement/playerMovement";
import { createGameContext } from "@jgengine/core/runtime/gameContext";
import { INPUT_COMMAND } from "@jgengine/core/runtime/hostedGameRunner";
import { createHostedWorldSession, memoryWorldStore } from "@jgengine/core/runtime/hostedWorldSession";
import { applyWorldDiff, createWorldViewState } from "@jgengine/core/runtime/worldReplication";
import type { WorldSnapshot } from "@jgengine/core/runtime/worldSnapshot";
import { createWorldGameHost } from "@jgengine/ws/worldHost";
import { game } from "./game.config";
import { createPizzaLoop, location, receiptFor, screenStore, shopStore, transport } from "./runtime";

test("four hosted pizza players share a physical handoff, release a disconnected courier, and settle once", async () => {
  const definition = { ...game.game, loop: createPizzaLoop({ hosted: true }), replication: { privatePerUser: true } };
  const models = contextModels(game);
  const options = { definition, content: game.content, ...(models === undefined ? {} : { models }), saveIntervalMs: 60_000 };
  const store = memoryWorldStore();
  const session = createHostedWorldSession({ ...options, store });
  const ctx = session.runner().context();
  const host = createWorldGameHost({ slotsPerServer: 4, session: () => session });
  const room = { gameId: "harbor-heat", serverId: "vell" };
  const join = (userId: string) => host.joinServer({ ...room, userId });
  const run = (userId: string, command: string, input: object = {}) => host.runCommand({ ...room, userId, command, input });
  const intent = async (userId: string, command = "pizza.use", input: object = {}) => {
    expect(await run(userId, command, input)).toEqual({ ok: true });
  };
  const shop = () => shopStore.read(ctx);
  const ticket = shop().orders[0]!.id;
  const pie = () => shop().orders.find((order) => order.id === ticket)!;
  const pose = (userId: string) => ctx.scene.entity.get(ctx.player.possession.active(userId))!;
  const seq = new Map<string, number>();
  const input = async (user: string, analog: Record<string, number> = {}) => {
    const serial = (seq.get(user) ?? 0) + 1;
    seq.set(user, serial);
    await intent(user, INPUT_COMMAND, { held: Object.keys(analog), analog, pointer: null, seq: serial });
  };
  const walk = async (user: string, marker: string, servingSide = 0) => {
    const [markerX, , z] = location(marker)!;
    const x = markerX + servingSide;
    const distance = () => Math.hypot(x - pose(user).position[0], z - pose(user).position[2]);
    for (let i = 0; i < 100 && distance() > 1.35; i++) {
      const [px, , pz] = pose(user).position;
      const yaw = playerMovementHeading(ctx, user);
      const [dx, dz] = [x - px, z - pz];
      const scale = Math.max(2, Math.hypot(dx, dz));
      const forward = (dx * Math.sin(yaw) + dz * Math.cos(yaw)) / scale;
      const right = (-dx * Math.cos(yaw) + dz * Math.sin(yaw)) / scale;
      await input(user, {
        [forward >= 0 ? "moveForward" : "moveBack"]: Math.abs(forward),
        [right >= 0 ? "moveRight" : "moveLeft"]: Math.abs(right),
      });
      host.tick(0.15);
    }
    if (distance() > 1.35) throw new Error(`${user} could not reach ${marker} from ${pose(user).position.join(",")}`);
    await input(user);
    host.tick(0.2);
  };
  const clientLoop = createPizzaLoop({ hosted: "client" });
  const clients: ReturnType<typeof createGameContext>[] = [];
  const viewer = (userId: string) => {
    const client = createGameContext({ definition, content: game.content, player: { userId, isNew: true } });
    clientLoop.onInit?.(client);
    clientLoop.onNewPlayer?.(client);
    clients.push(client);
    const view = createWorldViewState();
    let revision: number | null = null;
    let baseline: WorldSnapshot = {};
    return async () => {
      const frame = await host.pullWorld({ ...room, userId, sinceRevision: revision, view });
      if (frame == null) throw new Error(`No frame for ${userId}`);
      baseline = frame.kind === "baseline" ? frame.snapshot : applyWorldDiff(baseline, frame.diff);
      revision = frame.revision;
      expect((baseline["harbor.pizza.seat"] as [string, unknown][]).map(([id]) => id)).toEqual([userId]);
      client.hydrate(baseline);
      return client;
    };
  };

  try {
    await join("cook");
    await join("courier");
    await join("helper");
    const cook = viewer("cook");
    const courier = viewer("courier");
    expect(await run("outsider", "pizza.stock")).toEqual({ ok: false, reason: "not-a-player" });
    expect(await run("cook", "game.start")).toEqual({ ok: false, reason: "unknown-command" });
    await walk("cook", "pizza-counter");
    await intent("cook", "pizza.accept", { userId: "outsider" });
    expect(pie().stage).toBe("dough");
    const deadline = pie().deadline;
    expect(await join("fourth")).toEqual({ serverId: "vell", isNew: true });
    const fourth = await viewer("fourth")();
    const [startX, , startZ] = location("pizza-start")!;
    expect(pose("fourth").position[0]).toBe(startX);
    expect(pose("fourth").position[2]).toBe(startZ);
    expect(shopStore.read(fourth).orders[0]).toMatchObject({ id: ticket, deadline, stage: "dough" });
    await expect(join("fifth")).rejects.toThrow("Server is full");
    expect(ctx.scene.entity.get("host")).toBeNull();

    await intent("courier", "pizza.pause");
    expect(screenStore.read(await courier()).screen).toBe("pause");
    expect(screenStore.read(await cook()).screen).toBe("play");
    const now = shop().now;
    await walk("cook", "pizza-prep");
    expect(shop().now).toBeGreaterThan(now);
    expect(pie().deadline).toBe(deadline);
    await intent("cook");
    await intent("cook");
    await intent("cook");
    await intent("cook");
    await walk("cook", "pizza-oven");
    await intent("cook");
    expect(pie().stage).toBe("oven");
    host.tick(8);
    await intent("cook");
    await walk("cook", "pizza-pass");
    await intent("cook");
    expect(pie().stage).toBe("boxed");
    await intent("courier", "pizza.pause");
    await intent("courier", "pizza.use", { userId: "cook", position: location("pizza-rack") });
    expect(pie().stage).toBe("boxed");
    expect(screenStore.read(await courier()).message).toBe("Go to Delivery rack.");
    expect(screenStore.read(await cook()).message).toBe("");

    await walk("courier", "pizza-rack", 1.25);
    await walk("helper", "pizza-rack", 0.75);
    await Promise.all([intent("courier"), intent("helper")]);
    expect(pie()).toMatchObject({ stage: "carried", carrierId: "courier", deadline });
    await walk("courier", "pizza-bike");
    await walk("helper", "pizza-bike");
    await intent("courier", "pizza.bike");
    expect(transport(await courier())).toBe("pizza-bike");
    await intent("helper", "pizza.bike");
    expect(pose("helper").id).toBe("helper");
    expect(pose("courier").id).not.toBe("courier");
    await walk("courier", "pizza-drop-boardwalk");
    expect(pose("cook").position[2]).toBeLessThan(50);
    await input("courier", { moveForward: 1 });
    session.save();
    const saved = store.load()!;
    const { hostInput, ...durableWorld } = saved.snapshot;
    expect(hostInput).toEqual(expect.arrayContaining([expect.objectContaining({ userId: "courier" })]));
    const restored = createHostedWorldSession({ ...options, store: memoryWorldStore({ ...saved, snapshot: durableWorld }) });
    const restoredCtx = restored.runner().context();
    try {
      const restoredShop = shopStore.read(restoredCtx);
      expect(restoredShop.orders[0]).toMatchObject({ id: ticket, stage: "boxed", carrierId: null, deadline });
      expect(restoredShop.now).toBe(shop().now);
      expect(restoredShop.cash).toBe(3000);
      expect(restoredShop.stock).toEqual(shop().stock);
      expect(restored.members()).toEqual([]);
      expect(restoredCtx.scene.entity.get("courier")).toBeNull();
      expect(restoredCtx.scene.entity.get(pose("courier").id)).toMatchObject({ role: "prop", velocity: [0, 0, 0] });
      restored.join("courier", false);
      restored.tick(0.8);
      const reloaded = restoredCtx.scene.entity.get("courier")!;
      expect(reloaded.position[0]).toBe(startX);
      expect(reloaded.position[2]).toBe(startZ);
    } finally {
      definition.loop.onDispose?.(restoredCtx);
    }
    await host.leaveServer({ ...room, userId: "courier" });
    expect(session.members()).toEqual(["cook", "helper", "fourth"]);
    expect(session.runner().heldInput("courier")).toBeNull();
    expect(ctx.scene.entity.get("courier")).toBeNull();
    expect(pie()).toMatchObject({ stage: "boxed", carrierId: null, deadline });
    expect(shop().cash).toBe(3000);

    expect(await join("courier")).toEqual({ serverId: "vell", isNew: false });
    expect(transport(await courier())).toBe("foot");
    const spawn = pose("courier").position;
    await intent("courier", INPUT_COMMAND, { held: ["moveForward"], pointer: null, seq: seq.get("courier") });
    host.tick(0.8);
    expect(pose("courier").position).toEqual(spawn);
    await walk("courier", "pizza-rack", 1.25);
    await intent("courier");
    expect(pie()).toMatchObject({ stage: "carried", carrierId: "courier", deadline });
    await walk("courier", "pizza-drop-boardwalk");
    const delivery = { __jgWsOpId: "hand-off" };
    await intent("courier", "pizza.use", delivery);
    const paid = receiptFor(await courier())!;
    expect(paid.total).toBeGreaterThan(0);
    expect(paid.orderId).toBe(ticket);
    expect(receiptFor(await cook())).toBeNull();
    expect(shop().cash).toBe(3000 + paid.total);
    expect(shop().delivered).toBe(1);
    expect(shop().orders.filter((order) => order.stage === "offered")).toHaveLength(5);
    expect(pie()).toMatchObject({ stage: "delivered", carrierId: null });
    await intent("cook", "pizza.ticket");
    expect(screenStore.read(await cook()).selected).not.toBe("");
    expect(screenStore.read(await courier()).selected).toBe("");
    await intent("courier", "pizza.use", { __jgWsOpId: "fold-receipt" });
    await intent("courier", "pizza.use", { __jgWsOpId: "another-handoff" });
    expect(shop().cash).toBe(3000 + paid.total);
    await host.leaveServer({ ...room, userId: "courier" });
    await join("courier");
    await intent("courier", "pizza.use", delivery);
    expect(shop().cash).toBe(3000 + paid.total);
    expect(shop().delivered).toBe(1);
  } finally {
    await host.stop();
    for (const client of clients) clientLoop.onDispose?.(client);
    definition.loop.onDispose?.(ctx);
  }
}, 30_000);
