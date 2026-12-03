import { BackendClient } from "../client";
import type { GameDefinition } from "@jgengine/core/game/defineGame";
import { multiplayerAdapterKind } from "@jgengine/core/runtime/adapter";
import type { MultiplayerSession } from "@jgengine/core/runtime/transport";
import type { PoseSyncTuning } from "@jgengine/core/multiplayer/poseSyncGate";
import { createCloudflareGameBackend } from "./createCloudflareGameBackend";
import type { CloudflareGameApi, CloudflareGameClient } from "./createCloudflareGameTransport";

export function randomCloudflarePlayerId(): string {
  return `player-${Math.random().toString(36).slice(2, 10)}`;
}

export function resolveCloudflareMultiplayer(args: {
  game: GameDefinition;
  gameId: string;
  url?: string | undefined;
  client?: CloudflareGameClient;
  api?: CloudflareGameApi;
  userId?: string;
  force?: boolean;
  feedActions?: string[];
  poseTuning?: PoseSyncTuning;
}): MultiplayerSession | null {
  if (args.force !== true && multiplayerAdapterKind(args.game.multiplayer) !== "cloudflare") return null;
  const client = args.client ?? (args.url === undefined ? null : new BackendClient(args.url));
  if (client === null) return null;
  const userId = args.userId ?? randomCloudflarePlayerId();
  return {
    gameId: args.gameId,
    userId,
    backend: createCloudflareGameBackend({
      client,
      gameId: args.gameId,
      userId,
      api: args.api,
      poseTuning: args.poseTuning,
    }),
    feedActions: args.feedActions ?? ["entity.died"],
  };
}
