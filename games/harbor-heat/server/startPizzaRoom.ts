import { createServer } from "node:http";
import { isIP } from "node:net";

import type { GameDefinition } from "@jgengine/core/game/defineGame";
import type { GameContextContent, GameContextModels } from "@jgengine/core/runtime/gameContext";
import { INPUT_COMMAND, type InputFrame } from "@jgengine/core/runtime/hostedGameRunner";
import { createHostedWorldSessionAsync, memoryWorldStore, type HostedWorldStore, type SyncHostedWorldStore } from "@jgengine/core/runtime/hostedWorldSession";
import { DEFAULT_HOST_SAVE_INTERVAL_MS, resolveHostTickMs } from "@jgengine/core/runtime/hostPolicy";
import { createGameWsServer } from "@jgengine/node/wsServer";
import { DEFAULT_COMMAND_LIMITS } from "@jgengine/ws/commandMiddleware";
import { createWorldGameHost } from "@jgengine/ws/worldHost";

import { isPizzaRoomId, PIZZA_GAME_ID, PIZZA_ROOM_PATH, PIZZA_ROOM_SEATS } from "../src/pizza/network/room";

export interface PizzaRoomOptions {
  roomId: string;
  world: { game: GameDefinition; content: GameContextContent; models?: GameContextModels | undefined };
  intentCommands: readonly string[];
  authorizeSeat(credentials: { userId: string; token: string }): boolean | Promise<boolean>;
  store?: HostedWorldStore | SyncHostedWorldStore;
  bindAddress?: string;
  port?: number;
  graceMs?: number;
  tickMs?: number;
  autoTick?: boolean;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isAction = (value: unknown): boolean => typeof value === "string" && value.length > 0 && value.length <= 64;
const inRange = (value: unknown, min: number, max: number): boolean =>
  typeof value === "number" && value >= min && value <= max;

function isLiveInput(input: unknown): input is InputFrame & { seq?: number } {
  if (!isRecord(input) || input["tick"] !== undefined) return false;
  const { held, pointer, presses, analog, seq } = input;
  return Array.isArray(held) && held.length <= 32 && held.every(isAction)
    && (pointer === null || (isRecord(pointer) && inRange(pointer["x"], -1, 1)
      && inRange(pointer["y"], -1, 1) && typeof pointer["active"] === "boolean"))
    && (presses === undefined || (Array.isArray(presses) && presses.length <= 64 && presses.every(press =>
      isRecord(press) && isAction(press["action"]) && inRange(press["seq"], 0, Number.MAX_SAFE_INTEGER))))
    && (analog === undefined || analog === null || (isRecord(analog) && Object.keys(analog).length <= 32
      && Object.entries(analog).every(([action, value]) => isAction(action) && inRange(value, 0, 1))))
    && (seq === undefined || inRange(seq, 0, Number.MAX_SAFE_INTEGER));
}

export async function startPizzaRoom({
  roomId, world, intentCommands, authorizeSeat, store = memoryWorldStore(), bindAddress = "127.0.0.1",
  port = 0, graceMs, tickMs, autoTick = true,
}: PizzaRoomOptions) {
  if (!isPizzaRoomId(roomId)) throw new Error("Invalid pizza room ID");
  if (isIP(bindAddress) === 0 || bindAddress === "0.0.0.0" || bindAddress === "::") {
    throw new Error("Bind to one explicit loopback or LAN address");
  }
  const allowedIntents = new Set(intentCommands);
  const seats = new Map<string, { frameSeq?: number; pressSeq: number }>();
  let inputSerial = 0;
  const cadence = resolveHostTickMs(tickMs);
  const host = createWorldGameHost({
    slotsPerServer: PIZZA_ROOM_SEATS,
    async session() {
      const live = await createHostedWorldSessionAsync({
        definition: world.game,
        content: world.content,
        ...(world.models === undefined ? {} : { models: world.models }),
        store: {
          async load() {
            const record = await store.load();
            if (record === null) return null;
            const { hostInput: _heldBeforeShutdown, ...snapshot } = record.snapshot;
            return { ...record, snapshot };
          },
          save: async (record) => store.save(record),
        },
        saveIntervalMs: DEFAULT_HOST_SAVE_INTERVAL_MS,
      });
      return {
        ...live,
        join(userId, isNew) {
          const members = live.members();
          if (!members.includes(userId) && members.length >= PIZZA_ROOM_SEATS) throw new Error("Server is full");
          live.join(userId, isNew);
        },
      };
    },
  });
  const http = createServer((_request, response) => response.writeHead(404).end());
  const ws = createGameWsServer({
    host: {
      ...host,
      async joinServer(args) {
        if (args.gameId !== PIZZA_GAME_ID || (args.serverId !== undefined && args.serverId !== roomId)) {
          throw new Error("Pizza room not found");
        }
        if (args.role === "spectator") throw new Error("Spectators are forbidden in this room");
        try {
          const result = await host.joinServer({ ...args, serverId: roomId });
          if (!seats.has(args.userId)) seats.set(args.userId, { pressSeq: -1 });
          return result;
        } catch (error) {
          if (!seats.has(args.userId)) await host.leaveServer({ userId: args.userId, serverId: roomId }).catch(() => undefined);
          throw error;
        }
      },
      leaveServer(args) {
        seats.delete(args.userId);
        return host.leaveServer(args);
      },
      runCommand(args) {
        if (args.command === INPUT_COMMAND) {
          if (!isLiveInput(args.input)) return Promise.resolve({ ok: false, reason: "invalid-live-input" });
          const seat = seats.get(args.userId);
          if (seat === undefined) return Promise.resolve({ ok: false, reason: "not-a-player" });
          const { seq, presses, ...input } = args.input;
          if (seq !== undefined) {
            if (seat.frameSeq !== undefined && seq <= seat.frameSeq) return Promise.resolve({ ok: true });
            seat.frameSeq = seq;
          }
          const edges = presses === undefined ? {} : {
            presses: [...presses].sort((a, b) => a.seq - b.seq).flatMap((press) => {
              if (press.seq <= seat.pressSeq) return [];
              seat.pressSeq = press.seq;
              return [{ action: press.action, seq: ++inputSerial }];
            }),
          };
          return host.runCommand({ ...args, input: { ...input, ...edges, seq: ++inputSerial } });
        } else if (!allowedIntents.has(args.command)) {
          return Promise.resolve({ ok: false, reason: "remote-intent-forbidden" });
        }
        return host.runCommand(args);
      },
    },
    server: http,
    path: PIZZA_ROOM_PATH,
    maxConnections: 16,
    maxPayloadBytes: 16_384,
    limits: { ...DEFAULT_COMMAND_LIMITS, runCommand: { count: 120, perMs: 1_000 } },
    ...(graceMs === undefined ? {} : { graceMs }),
    async authenticate({ userId, token }) {
      if (!isPizzaRoomId(userId) || !token) return null;
      try {
        if (!(await authorizeSeat({ userId, token }))) return null;
        if (seats.delete(userId)) await host.leaveServer({ userId, serverId: roomId }).catch(() => undefined);
        return userId;
      } catch {
        return null;
      }
    },
  });
  ws.wss.on("connection", (socket) => socket.on("error", () => socket.terminate()));

  try {
    await new Promise<void>((resolve, reject) => {
      http.once("error", reject);
      http.listen({ port, host: bindAddress }, () => {
        http.off("error", reject);
        resolve();
      });
    });
  } catch (error) {
    await ws.close();
    throw error;
  }

  let closing: Promise<void> | undefined;
  function tick(dtSeconds: number): void {
    if (!Number.isFinite(dtSeconds) || dtSeconds < 0) throw new Error("Room ticks require finite, nonnegative seconds");
    if (closing === undefined && seats.size > 0) host.tick(dtSeconds);
  }
  let last = performance.now();
  const timer = autoTick ? setInterval(() => {
    const now = performance.now();
    tick((now - last) / 1_000);
    last = now;
  }, cadence) : undefined;

  const hostname = isIP(bindAddress) === 6 ? `[${bindAddress}]` : bindAddress;
  return {
    endpoint: `ws://${hostname}:${ws.port()}${PIZZA_ROOM_PATH}`,
    tick,
    close() {
      if (closing !== undefined) return closing;
      clearInterval(timer);
      const stopListening = new Promise<void>((resolve, reject) => {
        http.close((error) => error === undefined ? resolve() : reject(error));
        http.closeAllConnections();
      });
      closing = (async () => {
        try { await Promise.all([ws.close(), stopListening]); }
        finally { await host.stop(); }
      })();
      return closing;
    },
  };
}
