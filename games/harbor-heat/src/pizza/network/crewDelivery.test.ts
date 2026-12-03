import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join as joinPath } from "node:path";
import { contextModels } from "@jgengine/core/model/resolveModel";
import { createGameContext } from "@jgengine/core/runtime/gameContext";
import { INPUT_COMMAND } from "@jgengine/core/runtime/hostedGameRunner";
import type { WorldSyncFrame } from "@jgengine/core/runtime/transport";
import { createWorldMirror } from "@jgengine/core/runtime/worldMirror";
import { fileWorldStore } from "@jgengine/node/fileWorldStore";
import { makePizzaGame } from "../game.config";
import { location, PIZZA_ROOM_INTENTS, receiptFor, screenStore, shopStore } from "../runtime";
import { dialPizzaRoom } from "./dialPizzaRoom";
import { PIZZA_GAME_ID } from "./room";
import { startPizzaRoom, type PizzaRoomOptions } from "../../../server/startPizzaRoom";

test("a dropped courier reclaims a real handoff and one paid pie survives a host restart", async () => {
  const roomId = "vells-boardwalk";
  const hostGame = makePizzaGame("host");
  const clientGame = makePizzaGame("client");
  const directory = await mkdtemp(joinPath(tmpdir(), "vells-shift-"));
  const options: PizzaRoomOptions = {
    roomId, world: { game: hostGame.game, content: hostGame.content, models: contextModels(hostGame) },
    intentCommands: PIZZA_ROOM_INTENTS, autoTick: false, graceMs: 0,
    store: fileWorldStore(joinPath(directory, "world.json")),
    authorizeSeat: ({ userId, token }) => token === `fixture-seat-${userId}`,
  };
  let host = await startPizzaRoom(options);
  const connect = (userId: string) => {
    const wire = dialPizzaRoom({ endpoint: host.endpoint, roomId, userId, token: `fixture-seat-${userId}` });
    const ctx = createGameContext({ definition: clientGame.game, content: clientGame.content, player: { userId, isNew: true } });
    clientGame.game.loop.onInit?.(ctx);
    clientGame.game.loop.onNewPlayer?.(ctx);
    const mirror = createWorldMirror({ hydrate: (snapshot) => ctx.hydrate(snapshot) });
    const transport = wire.session.backend.transport;
    let stop: (() => void) | undefined;
    let synced = false;
    let closed = false;
    const run = async (command: string, input: object = {}) => {
      expect(await transport.runCommand({ serverId: roomId, command, input })).toEqual({ ok: true });
    };
    let seq = 0;
    return {
      ctx,
      async join() {
        const joined = await transport.joinServer({ gameId: PIZZA_GAME_ID });
        stop = wire.session.backend.feeds!.subscribeServer(roomId, (view) => {
          if (view === null) return;
          const frame = view.serverState as WorldSyncFrame;
          if (frame.kind === "baseline") {
            mirror.applyBaseline(frame.revision, frame.snapshot);
            synced = true;
          } else mirror.applyDiff(frame.diff);
        });
        return joined;
      },
      use: (input: object = {}) => run("pizza.use", input),
      fold: (orderId: string) => run("pizza.receipt.fold", { orderId }),
      move: (analog: Record<string, number>) => run(INPUT_COMMAND, { held: Object.keys(analog), pointer: null, analog, seq: ++seq }),
      position: () => synced ? ctx.scene.entity.get(userId)?.position : undefined,
      close() {
        if (closed) return;
        closed = true;
        stop?.(); wire.close(); clientGame.game.loop.onDispose?.(ctx);
      },
    };
  };
  const cook = connect("seat1");
  let courier = connect("seat2");
  const assistants = [connect("seat3"), connect("seat4")];
  const fifth = connect("seat5");
  let reopened: ReturnType<typeof connect> | undefined;
  const until = async (condition: () => boolean, note: string) => {
    const end = performance.now() + 2_000;
    while (!condition()) {
      if (performance.now() >= end) throw new Error(`Missing replicated update: ${note}`);
      await Bun.sleep(10);
    }
  };
  const walk = async (client: typeof cook, marker: string, servingSide = 0) => {
    const [x, , z] = location(marker)!;
    for (let stride = 0; stride < 50; stride++) {
      const [px, , pz] = client.position()!;
      const dx = x + servingSide - px;
      const dz = z - pz;
      const distance = Math.hypot(dx, dz);
      if (distance <= 1.15) {
        await client.move({});
        host.tick(0.2);
        return;
      }
      const scale = Math.max(2, distance);
      await client.move({
        [dx <= 0 ? "moveRight" : "moveLeft"]: Math.abs(dx) / scale,
        [dz >= 0 ? "moveForward" : "moveBack"]: Math.abs(dz) / scale,
      });
      host.tick(0.25);
      await until(() => client.position() !== undefined && (Math.abs(client.position()![0] - px) > 0.005 || Math.abs(client.position()![2] - pz) > 0.005), marker);
      await Bun.sleep(35);
    }
    throw new Error(`Could not walk to ${marker}`);
  };
  const shared = () => shopStore.read(cook.ctx);
  const ticketId = shared().orders[0]!.id;
  const ticket = () => shared().orders.find(({ id }) => id === ticketId)!;
  try {
    for (const joined of await Promise.all([cook.join(), courier.join()])) expect(joined).toMatchObject({ ok: true, serverId: roomId });
    await until(() => cook.position() !== undefined && courier.position() !== undefined, "both authenticated spawns");
    const coldCourier = courier.position();
    expect(coldCourier).not.toEqual(cook.position());
    expect(cook.ctx.scene.entity.get("seat2")?.name).toBe("ped_beach");
    await walk(cook, "pizza-counter");
    await cook.use();
    await until(() => ticket().stage === "dough", "accepted ticket");
    await walk(cook, "pizza-prep");
    for (const step of ["Stretch dough", "Spread sauce", "Add cheese"]) await cook.use({ orderId: ticketId, step });
    await cook.use({ orderId: ticketId, step: "Add cheese" });
    expect(ticket().toppings).toEqual(["cheese"]);
    await cook.use({ orderId: ticketId, step: "Add basil" });
    await walk(cook, "pizza-oven");
    await cook.use();
    await until(() => ticket().stage === "oven", "loaded oven");
    host.tick(8);
    await cook.use();
    await walk(cook, "pizza-pass");
    await cook.use();
    await until(() => shopStore.read(courier.ctx).orders[0]?.stage === "boxed", "boxed pie visible from the courier seat");
    expect(courier.position()).toEqual(coldCourier);
    await walk(courier, "pizza-rack", 1.25);
    await courier.use();
    await until(() => ticket().carrierId === "seat2", "courier claim visible from the cook seat");
    courier.close();
    await until(() => ticket().stage === "boxed" && ticket().carrierId === null, "the dropped courier’s pie returns to the rack");
    courier = connect("seat2");
    expect(await courier.join()).toMatchObject({ ok: true, isNew: false });
    await until(() => courier.position() !== undefined, "rejoining courier has a fresh authoritative pose");
    await walk(courier, "pizza-rack", 1.25);
    await courier.use();
    await until(() => ticket().carrierId === "seat2", "the same courier can claim the box again");
    await walk(courier, "pizza-drop-boardwalk");
    await courier.use();
    await until(() => shared().delivered === 1 && receiptFor(courier.ctx) !== null, "paid sale on both seats");
    const payment = receiptFor(courier.ctx)!;
    expect(payment).toMatchObject({ orderId: ticketId, base: 1200, deduction: 0 });
    expect(payment.tip).toBeGreaterThan(0);
    expect(payment.total).toBe(payment.base + payment.tip);
    expect(receiptFor(cook.ctx)).toBeNull();
    expect(shared()).toMatchObject({ cash: 3000 + payment.total, delivered: 1, failed: 0, rating: 5 });
    await courier.fold("outdated-slip");
    expect(screenStore.read(courier.ctx).receipt).toBe(true);
    await courier.fold(ticketId);
    await until(() => !screenStore.read(courier.ctx).receipt, "the courier folds this receipt");
    await courier.fold(ticketId);
    expect(shared().cash).toBe(3000 + payment.total);
    for (const seat of assistants) expect(await seat.join()).toMatchObject({ ok: true, isNew: true });
    expect(await fifth.join()).toEqual({ ok: false, reason: "full" });
    await until(() => ["seat1", "seat2", "seat3", "seat4"].every(id => cook.ctx.scene.entity.get(id) !== null), "all four avatars replicate");
    const frames = ["seat1", "seat2", "seat3", "seat4"].map(id => cook.ctx.scene.entity.get(id)!);
    expect(new Set(frames.map(entity => entity.name)).size).toBe(4);
    expect(new Set(frames.map(entity => entity.position.join(","))).size).toBe(4);
    for (const frame of frames.slice(2)) {
      const [x, , z] = location(`pizza-crew-${frame.id}`)!;
      expect([frame.position[0], frame.position[2]]).toEqual([x, z]);
    }
    for (const seat of assistants) seat.close();
    fifth.close();
    cook.close();
    courier.close();
    await host.close();
    host = await startPizzaRoom(options);
    host.tick(12);
    reopened = connect("seat2");
    expect(await reopened.join()).toMatchObject({ ok: true, isNew: false });
    await until(() => reopened?.position() !== undefined, "the room reopens from its named file");
    const restored = shopStore.read(reopened.ctx);
    expect(restored).toMatchObject({ cash: 3000 + payment.total, delivered: 1 });
    expect(restored.orders.find((order) => order.id === ticketId)?.stage).toBe("delivered");
    expect(restored.receipt).toMatchObject({ orderId: ticketId, total: payment.total });
  } finally {
    for (const seat of assistants) seat.close();
    fifth.close();
    cook.close();
    courier.close();
    reopened?.close();
    try { await host.close(); }
    finally { await rm(directory, { recursive: true, force: true }); }
  }
}, 25_000);
