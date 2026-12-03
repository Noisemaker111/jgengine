# Harbor Heat pizza room transport

`startPizzaRoom` is the Bun host entry point in this checkout. It uses the engine's Node WebSocket server. Pass the pizza playable's `{ game, content, models: contextModels(playable) }` (or equivalent headless world adapter), a stable room ID, the names of remotely callable pizza intents, and an `authorizeSeat({ userId, token })` callback. The callback must verify that the private credential belongs to the **specific** stable ID, not just that the caller knows the room name. The module issues no credentials and installs no auth provider.

One listener serves one configured room. Four player members can hold seats; spectators and other room IDs are refused. The engine owns the seat admission queue, grace period (15 seconds by default), resume tickets, replication, and command dispatch. The game adapter owns actor creation, locality and rules for each intent; keep settlement, debug commands and direct ledger writes off the remote allowlist. Network movement accepts bounded live input, not a client-selected simulation tick.

The host binds `127.0.0.1` by default; set `bindAddress` to a specific LAN interface IP on a trusted network to listen there instead. Pass its returned `endpoint` to the client. The clock runs at the engine's default host cadence while seats are held (including reconnect grace); an empty room does not tick. `close()` drains socket work and saves the hosted world. The default store is in memory. For persistence, inject e.g. `fileWorldStore(pathToVersionedPizzaRoomSave)` from `@jgengine/node/fileWorldStore`. Use a separate store/path per room, outside the checkout, and don't share it with the solo save. The engine can reserve a seat in memory if admission writes fail; retry as the same identity once storage recovers, or restart the room. There is no cross-process lease.

`dialPizzaRoom({ endpoint, roomId, userId, token })` returns `{ session, close }`. Pass `session` as the shell's explicit `multiplayer` prop and use a playable with `ws({ authority: "server" })` for that online mount. Keep the offline mount separate so solo still needs no endpoint or identity. Close the backend when leaving or switching rooms. An existing dialer automatically reconnects and restores subscriptions using the engine's in-memory resume ticket. After a host restart or page reload, a fresh dialer should use the original seat credential; the hosted save restores the world, not router tickets. Never put credentials in the endpoint or logs.

This is a local development transport, not a public server or a playable CLI. The plain WS listener does not terminate TLS. Browser secure-origin and mixed-content rules still apply; the loopback test does not establish browser, mobile, second-device LAN or WSS connectivity.

From the repository root:

```sh
bun run test games/harbor-heat/src/pizza/network/pizzaRoom.test.ts
bun --cwd=games/harbor-heat run check-types
```

The tests use real TCP WebSockets, the production engine router and a fixture GameContext, not the pizza UI or rules. Phase B still needs the real-playable adapter and browser proof of the shared order, courier disconnect/rejoin and one settlement.
