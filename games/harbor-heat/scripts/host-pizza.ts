import { randomBytes, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { contextModels } from "@jgengine/core/model/resolveModel";
import { fileWorldStore } from "@jgengine/node/fileWorldStore";
import { makePizzaGame } from "../src/pizza/game.config";
import { isPizzaRoomId, PIZZA_ROOM_SEATS } from "../src/pizza/network/room";
import { startPizzaRoom } from "../server/startPizzaRoom";
import { PIZZA_ROOM_INTENTS } from "../src/pizza/runtime";

const { values } = parseArgs({
  options: {
    room: { type: "string", default: "vells" },
    ip: { type: "string", default: "127.0.0.1" },
    port: { type: "string", default: "8080" },
    data: { type: "string" },
  },
});
const { room, ip } = values;
const port = Number(values.port);
if (!isPizzaRoomId(room) || !Number.isInteger(port) || port < 0 || port > 65535) throw new Error("Invalid room ID or port");

const root = resolve(values.data ?? resolve(homedir(), ".local/share/harbor-heat"), room);
await mkdir(root, { recursive: true, mode: 0o700 });
const passesPath = resolve(root, "seat-passes.json");
const seatIds = Array.from({ length: PIZZA_ROOM_SEATS }, (_, index) => `seat${index + 1}`);
try {
  const invites = seatIds.map((id) => `${id}.${randomBytes(24).toString("base64url")}`);
  await writeFile(passesPath, JSON.stringify(invites, null, 2) + "\n", { flag: "wx", mode: 0o600 });
} catch (error) {
  if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
}
const passes: unknown = JSON.parse(await readFile(passesPath, "utf8"));
if (!Array.isArray(passes) || passes.length !== PIZZA_ROOM_SEATS || passes.some((pass, i) =>
  typeof pass !== "string" || !new RegExp(`^${seatIds[i]}\\.[A-Za-z0-9_-]{32}$`).test(pass),
)) throw new Error("Invalid local seat-passes file");
const seats = new Map(seatIds.map((id, i) => [id, Buffer.from((passes[i] as string).slice(id.length + 1))]));

const playable = makePizzaGame("host");
const disk = fileWorldStore(resolve(root, "world.json"));
const launched = await startPizzaRoom({
  roomId: room,
  bindAddress: ip,
  port,
  graceMs: 0,
  world: { game: playable.game, content: playable.content ?? {}, models: contextModels(playable) },
  intentCommands: PIZZA_ROOM_INTENTS,
  store: {
    async load() {
      const record = await disk.load();
      if (record === null) return null;
      const { hostInput: _heldBeforeShutdown, ...snapshot } = record.snapshot;
      return { ...record, snapshot };
    },
    save: (record) => disk.save(record),
  },
  authorizeSeat({ userId, token }) {
    const expected = seats.get(userId);
    if (expected === undefined || token.length !== 32) return false;
    const supplied = Buffer.from(token);
    return expected.length === supplied.length && timingSafeEqual(expected, supplied);
  },
});
console.log(`Vell’s room ${room}: ${launched.endpoint}\nPrivate seat passes: ${passesPath}`);
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => {
  void launched.close().then(() => process.exit(0), () => process.exit(1));
});
