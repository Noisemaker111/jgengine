import { contextModels } from "@jgengine/core/model/resolveModel";
import { startPizzaRoom } from "../server/startPizzaRoom";
import { makePizzaGame } from "../src/pizza/game.config";
import { PIZZA_ROOM_INTENTS } from "../src/pizza/runtime";

const world = makePizzaGame("host");
const room = await startPizzaRoom({
  roomId: "vells",
  bindAddress: "127.0.0.1",
  port: 8080,
  graceMs: 0,
  world: { game: world.game, content: world.content ?? {}, models: contextModels(world) },
  intentCommands: PIZZA_ROOM_INTENTS,
  authorizeSeat: ({ userId, token }) => /^seat[1-4]$/.test(userId) && token === `harbor-browser-fixture-${userId}`.padEnd(32, "0"),
});
console.log(`Local browser proof room: ${room.endpoint}`);
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => {
  void room.close().then(() => process.exit(0), () => process.exit(1));
});
