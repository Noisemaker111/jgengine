# Harbor Heat pizza room transport

`startPizzaRoom` is the Bun host entry point in this checkout. It uses the engine's Node WebSocket server. Pass the pizza playable's `{ game, content, models: contextModels(playable) }` (or equivalent headless world adapter), a stable room ID, the names of remotely callable pizza intents, and an `authorizeSeat({ userId, token })` callback. The callback must verify that the private credential belongs to the **specific** stable ID, not just that the caller knows the room name. The module issues no credentials and installs no auth provider.

One listener serves one configured room. Four player members can hold seats; spectators and other room IDs are refused. The engine owns the seat admission queue, grace period (15 seconds by default), resume tickets, replication, and command dispatch. The game adapter owns actor creation, locality and rules for each intent; keep settlement, debug commands and direct ledger writes off the remote allowlist. Network movement accepts bounded live input, not a client-selected simulation tick.

The host binds `127.0.0.1` by default; set `bindAddress` to a specific LAN interface IP on a trusted network to listen there instead. Pass its returned `endpoint` to the client. The clock runs at the engine's default host cadence while seats are held (including reconnect grace); an empty room does not tick. A failed admission frees its world seat instead of starting the clock. `close()` drains socket work and saves the hosted world. The adapter defaults to memory storage; the CLI uses a separate file per named room, outside the checkout and independent of solo saves. Run only one host per save: there is no cross-process lease.

`dialPizzaRoom({ endpoint, roomId, userId, token })` returns `{ session, close }`. `HarborApp` passes the session to the shell only for crew play; Shift alone needs no endpoint or identity. Brief interruptions can resume with the engine's in-memory ticket. After host restart or page reload, rejoin with the original seat pass; the save restores the world, not router tickets or held inputs. Never put seat passes in links or logs.

Start a named host with `bun --cwd=games/harbor-heat run host:room --room vells --ip 127.0.0.1 --port 8080`, then use **Join the crew** in Harbor Heat. Share each seat's pass privately from the host's credentials file. The listener is unencrypted `ws://`, intended for loopback or a trusted LAN with a compatible game origin. The CLI does not provision a public server, terminate TLS, or make insecure LAN sockets accessible from HTTPS pages.

From the repository root:

```sh
bun run test games/harbor-heat/src/pizza/network
bun --cwd=games/harbor-heat run check-types
```

The socket tests use the production router over TCP. The full-game test uses the pizza playable and a temporary room save, so the host resolves the kitchen handoff, courier disconnect and rejoin, and persisted settlement rather than the clients supplying those results.
