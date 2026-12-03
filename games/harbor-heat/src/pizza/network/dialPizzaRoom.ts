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
}

export function dialPizzaRoom({ endpoint, roomId, userId, token, webSocketFactory, reconnectDelayMs }: DialPizzaRoomOptions) {
  const url = new URL(endpoint);
  if ((url.protocol !== "ws:" && url.protocol !== "wss:") || url.username || url.password || url.search || url.hash) {
    throw new Error("Use a ws:// or wss:// endpoint without credentials, query or fragment");
  }
  if (!isPizzaRoomId(roomId) || !isPizzaRoomId(userId) || !token) throw new Error("Invalid pizza room or seat credentials");

  const ws = createWsBackend({
    url: url.href,
    userId,
    token,
    ...(webSocketFactory === undefined ? {} : { webSocketFactory }),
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
        joinServer: (args) => ws.transport.joinServer({ ...args, serverId: args.serverId ?? roomId }),
      },
    },
  } satisfies MultiplayerSession;
  return { session, close: ws.close };
}
