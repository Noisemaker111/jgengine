import type { MultiplayerSession } from "@jgengine/core/runtime/transport";
import { createWsBackend, type WsBackendOptions } from "@jgengine/ws/createWsBackend";

import { isPizzaRoomId, PIZZA_GAME_ID } from "./room";

export interface DialPizzaRoomOptions {
  endpoint: string;
  roomId: string;
  userId: string;
  token: string;
  webSocketFactory?: WsBackendOptions["webSocketFactory"];
  reconnectDelayMs?: number;
  onRoomLost?: () => void;
}

export function dialPizzaRoom({ endpoint, roomId, userId, token, webSocketFactory, reconnectDelayMs, onRoomLost }: DialPizzaRoomOptions) {
  const url = new URL(endpoint);
  if ((url.protocol !== "ws:" && url.protocol !== "wss:") || url.username || url.password || url.search || url.hash) {
    throw new Error("Use a ws:// or wss:// endpoint without credentials, query or fragment");
  }
  if (!isPizzaRoomId(roomId) || !isPizzaRoomId(userId) || !token) throw new Error("Invalid pizza room or seat credentials");

  let closed = false;
  let joined = false;
  const ws = createWsBackend({
    url: url.href,
    userId,
    token,
    webSocketFactory(address) {
      const socket = webSocketFactory === undefined ? new WebSocket(address) : webSocketFactory(address);
      socket.addEventListener("close", (event) => {
        if (closed || !joined || onRoomLost === undefined || !event.wasClean) return;
        close();
        onRoomLost();
      });
      return socket;
    },
    ...(reconnectDelayMs === undefined ? {} : { reconnectDelayMs }),
  });
  const session = {
    gameId: PIZZA_GAME_ID,
    userId,
    feedActions: [],
    backend: {
      ...ws,
      transport: {
        ...ws.transport,
        async joinServer(args) {
          const result = await ws.transport.joinServer({ ...args, serverId: args.serverId ?? roomId });
          if (result.ok) joined = true;
          return result;
        },
      },
    },
  } satisfies MultiplayerSession;
  function close() {
    if (closed) return;
    closed = true;
    ws.close();
  }
  return { session, close };
}
