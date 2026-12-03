import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join as joinPath } from "node:path";

import { defineGameDefinition } from "@jgengine/core/game/defineGame";
import { ws } from "@jgengine/core/runtime/adapter";
import { INPUT_COMMAND } from "@jgengine/core/runtime/hostedGameRunner";
import type { WorldSyncFrame } from "@jgengine/core/runtime/transport";
import { createWorldMirror } from "@jgengine/core/runtime/worldMirror";
import type { WorldSnapshot } from "@jgengine/core/runtime/worldSnapshot";
import { fileWorldStore } from "@jgengine/node/fileWorldStore";

import { dialPizzaRoom, type DialPizzaRoomOptions } from "./dialPizzaRoom";
import { PIZZA_GAME_ID } from "./room";
import { startPizzaRoom, type PizzaRoomOptions } from "../../../server/startPizzaRoom";

const ROOM = "vell-boardwalk";
const CLAIM = "test.claim-ticket";
const ADMIN = "test.set-clock";

const world: PizzaRoomOptions["world"] = {
  content: { entityById: () => ({}) },
  game: defineGameDefinition({
    name: "Pizza transport fixture",
    multiplayer: ws({ authority: "server" }),
    simulation: { hz: 20 },
    features: { players: true },
    loop: {
      onInit(ctx) {
        ctx.game.commands.define(ADMIN, { apply(state) { state.game.store.set("ticks", 99); } });
        ctx.game.commands.define(CLAIM, {
          decode(input) {
            return input !== null && typeof input === "object" && "ticketId" in input
              && input.ticketId === "first" && Object.keys(input).length === 1
              ? { ok: true, value: input.ticketId }
              : { ok: false, reason: "invalid-ticket-intent" };
          },
          validate: (state) => state.game.store.get("claimedBy") === undefined ? null : { reason: "ticket-taken" },
          apply(state) {
            state.game.store.set("claimedBy", state.game.commands.actor());
          },
        });
      },
      onNewPlayer(ctx, player) {
        if (player !== undefined && ctx.scene.entity.get(player.userId) === null) {
          ctx.scene.entity.spawn("courier", { id: player.userId, position: [0, 0, 0] });
        }
      },
      onPlayerLeave(ctx, player) {
        ctx.scene.entity.despawn(player.userId);
      },
      onTick(ctx) {
        ctx.game.store.set("ticks", (Number(ctx.game.store.get("ticks")) || 0) + 1);
        const input = ctx.game.players?.input("alice");
        if (input !== undefined && input !== null) {
          ctx.game.store.set("held", input.held);
          for (const press of input.presses ?? []) {
            ctx.game.store.set("presses", [...(ctx.game.store.get("presses") as string[] | undefined ?? []), press.action]);
          }
        }
      },
    },
  }),
};

type Client = ReturnType<typeof dialPizzaRoom>;
type Host = Awaited<ReturnType<typeof startPizzaRoom>>;

function connect(host: Host, userId: string, overrides: Partial<DialPizzaRoomOptions> = {}): Client {
  return dialPizzaRoom({
    endpoint: host.endpoint, roomId: ROOM, userId, token: `fixture-seat-${userId}`, ...overrides,
  });
}

function join(client: Client) {
  return client.session.backend.transport.joinServer({ gameId: PIZZA_GAME_ID });
}

function claim(client: Client, input: unknown = { ticketId: "first" }) {
  return client.session.backend.transport.runCommand({ serverId: ROOM, command: CLAIM, input });
}

function valueAt(snapshot: WorldSnapshot, key: string): unknown {
  return (snapshot["store"] as [string, unknown][] | undefined)?.find(([id]) => id === key)?.[1];
}

function observe(client: Client) {
  let snapshot: WorldSnapshot = {};
  let members: string[] = [];
  let baselines = 0;
  const mirror = createWorldMirror({ hydrate(next) { snapshot = next; } });
  const stop = client.session.backend.feeds!.subscribeServer(ROOM, view => {
    if (view === null) return;
    const frame = view.serverState as WorldSyncFrame;
    members = view.memberUserIds;
    if (frame.kind === "baseline") {
      baselines += 1;
      mirror.applyBaseline(frame.revision, frame.snapshot);
    } else {
      mirror.applyDiff(frame.diff);
    }
  });
  return { state: () => ({ snapshot, members, baselines }), stop };
}

async function until(condition: () => boolean) {
  const deadline = performance.now() + 2_000;
  while (!condition()) {
    if (performance.now() >= deadline) throw new Error("Timed out awaiting a replicated world frame");
    await Bun.sleep(5);
  }
}

test("four socket seats share authoritative state; a fifth is rejected and reconnect reuses the seat", async () => {
  let aliceAuth = 0;
  const host = await startPizzaRoom({
    roomId: ROOM, world, intentCommands: [CLAIM], autoTick: false, graceMs: 500,
    authorizeSeat({ userId, token }) {
      if (userId === "alice") aliceAuth += 1;
      return token === `fixture-seat-${userId}`;
    },
  });
  let aliceSocket: WebSocket | undefined;
  const alice = connect(host, "alice", {
    reconnectDelayMs: 50,
    webSocketFactory(endpoint) {
      aliceSocket = new WebSocket(endpoint);
      return aliceSocket;
    },
  });
  const beth = connect(host, "beth");
  const cam = connect(host, "cam");
  const dev = connect(host, "dev");
  const fifth = connect(host, "fifth");
  const impersonator = connect(host, "alice", { token: "wrong-fixture-token" });
  const wrongRoom = connect(host, "unlisted", { roomId: "another-room" });
  try {
    const admitted = await Promise.all([alice, beth, cam, dev].map(join));
    for (const result of admitted) expect(result).toMatchObject({ ok: true, serverId: ROOM, isNew: true });
    expect(await join(fifth)).toEqual({ ok: false, reason: "full" });
    expect(await join(impersonator)).toEqual({ ok: false, reason: "unauthorized" });
    expect(await join(wrongRoom)).toEqual({ ok: false, reason: "closed" });
    expect(await fifth.session.backend.transport.joinServer({ gameId: PIZZA_GAME_ID, role: "spectator" }))
      .toEqual({ ok: false, reason: "unauthorized" });

    const a = observe(alice);
    const b = observe(beth);
    await until(() => a.state().baselines === 1 && b.state().baselines === 1);
    expect(a.state().members.toSorted()).toEqual(["alice", "beth", "cam", "dev"]);
    expect((a.state().snapshot["entities"] as { id: string }[]).map(entity => entity.id).toSorted())
      .toEqual(["alice", "beth", "cam", "dev"]);

    expect(await claim(fifth)).toEqual({ ok: false, reason: "not-a-player" });
    expect(await alice.session.backend.transport.runCommand({ serverId: ROOM, command: ADMIN, input: {} }))
      .toEqual({ ok: false, reason: "remote-intent-forbidden" });
    expect(await claim(alice, { ticketId: "first", actor: "beth" })).toEqual({ ok: false, reason: "invalid-ticket-intent" });
    const input = { held: [], pointer: null };
    const sendInput = (data: unknown) => alice.session.backend.transport.runCommand({ serverId: ROOM, command: INPUT_COMMAND, input: data });
    expect(await sendInput({ ...input, tick: 9_000 })).toEqual({ ok: false, reason: "invalid-live-input" });
    expect(await sendInput(input)).toEqual({ ok: true });
    const outcomes = await Promise.all([claim(alice), claim(beth)]);
    expect(outcomes.filter(result => result.ok)).toHaveLength(1);
    expect(outcomes).toContainEqual({ ok: false, reason: "ticket-taken" });
    const winner = outcomes[0]?.ok ? "alice" : "beth";
    host.tick(0.05);
    await until(() => valueAt(a.state().snapshot, "ticks") === 1 && valueAt(b.state().snapshot, "ticks") === 1);
    expect(valueAt(a.state().snapshot, "claimedBy")).toBe(winner);
    expect(valueAt(b.state().snapshot, "claimedBy")).toBe(winner);

    const authBeforeDrop = aliceAuth;
    const priorSocket = aliceSocket!;
    priorSocket.close();
    await until(() => a.state().baselines === 2);
    expect(aliceSocket).not.toBe(priorSocket);
    expect(aliceAuth).toBe(authBeforeDrop);
    expect(a.state().members.toSorted()).toEqual(["alice", "beth", "cam", "dev"]);
    expect(valueAt(a.state().snapshot, "claimedBy")).toBe(winner);
    expect(await claim(alice)).toEqual({ ok: false, reason: "ticket-taken" });
    expect(await join(fifth)).toEqual({ ok: false, reason: "full" });

    dev.close();
    expect(await join(fifth)).toEqual({ ok: false, reason: "full" });
    await until(() => !b.state().members.includes("dev"));
    expect(await join(fifth)).toMatchObject({ ok: true, serverId: ROOM, isNew: true });
    await until(() => b.state().members.includes("fifth"));
    expect(b.state().members.toSorted()).toEqual(["alice", "beth", "cam", "fifth"]);
    a.stop();
    b.stop();
  } finally {
    for (const client of [alice, beth, cam, dev, fifth, impersonator, wrongRoom]) client.close();
    await host.close();
  }
});

test("an injected file store restores the named room and does not advance its empty clock", async () => {
  const directory = await mkdtemp(joinPath(tmpdir(), "pizza-room-"));
  const store = fileWorldStore(joinPath(directory, "shop-v1.json"));
  const options: PizzaRoomOptions = {
    roomId: ROOM, world, store, intentCommands: [CLAIM], autoTick: false,
    authorizeSeat: ({ token }) => token === "fixture-seat-alice",
  };
  let host: Host | undefined;
  let alice: Client | undefined;
  try {
    host = await startPizzaRoom(options);
    alice = connect(host, "alice");
    expect(await join(alice)).toMatchObject({ ok: true, isNew: true });
    expect(await claim(alice)).toEqual({ ok: true });
    host.tick(0.05);
    await alice.session.backend.transport.leaveServer({ serverId: ROOM });
    host.tick(20);
    alice.close();
    await host.close();

    host = await startPizzaRoom(options);
    host.tick(20);
    alice = connect(host, "alice");
    expect(await join(alice)).toMatchObject({ ok: true, isNew: false });
    const result = observe(alice);
    await until(() => result.state().baselines === 1);
    expect(result.state().members).toEqual(["alice"]);
    expect(valueAt(result.state().snapshot, "claimedBy")).toBe("alice");
    expect(valueAt(result.state().snapshot, "ticks")).toBe(1);
    expect(await claim(alice)).toEqual({ ok: false, reason: "ticket-taken" });
    result.stop();
  } finally {
    alice?.close();
    try { await host?.close(); }
    finally { await rm(directory, { recursive: true, force: true }); }
  }
});

test("the default running host advances a joined world over real time", async () => {
  const host = await startPizzaRoom({
    roomId: ROOM, world, intentCommands: [], authorizeSeat: () => true,
  });
  const alice = connect(host, "alice");
  try {
    expect(await join(alice)).toMatchObject({ ok: true, serverId: ROOM });
    const result = observe(alice);
    await until(() => Number(valueAt(result.state().snapshot, "ticks")) > 0);
    result.stop();
  } finally {
    alice.close();
    await host.close();
  }
});

test("failed admission frees its seat and cannot advance an unoccupied room", async () => {
  let firstWrite = true;
  const host = await startPizzaRoom({
    roomId: ROOM, world, intentCommands: [], autoTick: false, authorizeSeat: () => true,
    store: {
      load: () => null,
      save: () => {
        if (!firstWrite) return;
        firstWrite = false;
        throw new Error("fixture store write failed");
      },
    },
  });
  const clients = ["alice", "beth", "cam", "dev", "fifth"].map(id => connect(host, id));
  const [alice, beth, cam, dev, fifth] = clients as [Client, Client, Client, Client, Client];
  try {
    await expect(join(alice)).rejects.toThrow("fixture store write failed");
    host.tick(1);
    const successful = await Promise.all([beth, cam, dev].map(join));
    expect(successful.every(result => result.ok)).toBe(true);
    expect(await join(fifth)).toMatchObject({ ok: true, serverId: ROOM });
    expect(await join(alice)).toEqual({ ok: false, reason: "full" });
    const result = observe(fifth);
    await until(() => result.state().baselines === 1);
    expect(result.state().members.toSorted()).toEqual(["beth", "cam", "dev", "fifth"]);
    expect(valueAt(result.state().snapshot, "ticks")).toBeUndefined();
    result.stop();
  } finally {
    for (const client of clients) client.close();
    await host.close();
  }
});

test("a replaced room tab returns to its entrance and stops ticking the room before the replacement joins", async () => {
  const host = await startPizzaRoom({
    roomId: ROOM, world, intentCommands: [], autoTick: false, authorizeSeat: () => true,
  });
  let lost = 0;
  const first = connect(host, "alice", { onRoomLost: () => { lost += 1; } });
  const replacement = connect(host, "alice");
  const input = (client: Client, seq: number, held: string[], action: string) =>
    client.session.backend.transport.runCommand({ serverId: ROOM, command: INPUT_COMMAND,
      input: { seq, held, pointer: null, presses: [{ action, seq }] } });
  try {
    expect(await join(first)).toMatchObject({ ok: true, isNew: true });
    expect(await input(first, 9_000, ["moveForward"], "first-edge")).toEqual({ ok: true });
    host.tick(0.05);
    await replacement.session.backend.browse({ gameId: PIZZA_GAME_ID });
    await until(() => lost === 1);
    host.tick(2);
    expect(await join(replacement)).toMatchObject({ ok: true, isNew: false });
    const view = observe(replacement);
    await until(() => view.state().baselines === 1);
    expect(valueAt(view.state().snapshot, "ticks")).toBe(1);
    expect(view.state().members).toEqual(["alice"]);
    expect(valueAt(view.state().snapshot, "presses")).toEqual(["first-edge"]);
    expect(await input(replacement, 1, ["moveBack"], "replacement-edge")).toEqual({ ok: true });
    expect(await input(replacement, 1, ["moveForward"], "duplicate-edge")).toEqual({ ok: true });
    host.tick(0.05);
    await until(() => valueAt(view.state().snapshot, "ticks") === 2);
    expect(valueAt(view.state().snapshot, "held")).toEqual(["moveBack"]);
    expect(valueAt(view.state().snapshot, "presses")).toEqual(["first-edge", "replacement-edge"]);
    view.stop();
  } finally {
    first.close();
    replacement.close();
    await host.close();
  }
});

test("a live tab with an expired resume ticket returns to its entrance after a cold restart", async () => {
  const options: PizzaRoomOptions = {
    roomId: ROOM, world, intentCommands: [], autoTick: false,
    authorizeSeat: ({ userId, token }) => token === `fixture-seat-${userId}`,
  };
  let host = await startPizzaRoom(options);
  const port = Number(new URL(host.endpoint).port);
  let lost = 0;
  const first = connect(host, "alice", { reconnectDelayMs: 30, onRoomLost: () => { lost += 1; } });
  let replacement: Client | undefined;
  try {
    expect(await join(first)).toMatchObject({ ok: true });
    await host.close();
    host = await startPizzaRoom({ ...options, port });
    await until(() => lost === 1);
    replacement = connect(host, "alice");
    expect(await join(replacement)).toMatchObject({ ok: true });
  } finally {
    first.close();
    replacement?.close();
    await host.close();
  }
});

test.each([true, false])("an interrupted resume releases the seat (old socket already closed: %s)", async (dropped) => {
  const graceMs = 150;
  const host = await startPizzaRoom({
    roomId: ROOM, world, intentCommands: [], autoTick: false, graceMs,
    authorizeSeat: ({ userId, token }) => token === `fixture-seat-${userId}`,
  });
  const first = connect(host, "alice", { onRoomLost: () => {} });
  let resume: Client | undefined;
  let replacement: Client | undefined;
  try {
    const admitted = await join(first);
    if (!admitted.ok || admitted.resumeTicket === undefined) throw new Error("Fixture did not get a resume ticket");
    host.tick(0.05);
    if (dropped) first.close();
    resume = connect(host, "alice", { token: admitted.resumeTicket.token });
    await resume.session.backend.browse({ gameId: PIZZA_GAME_ID });
    resume.close();
    await Bun.sleep(2 * graceMs);
    host.tick(1);
    replacement = connect(host, "alice");
    expect(await join(replacement)).toMatchObject({ ok: true, isNew: false });
    const view = observe(replacement);
    await until(() => view.state().baselines === 1);
    expect(valueAt(view.state().snapshot, "ticks")).toBe(1);
    view.stop();
  } finally {
    first.close();
    resume?.close();
    replacement?.close();
    await host.close();
  }
});
