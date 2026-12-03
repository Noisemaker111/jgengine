import type { LiveGameBackend } from "@jgengine/core/runtime/transport";
import type { PoseSyncTuning } from "@jgengine/core/multiplayer/poseSyncGate";
import {
  createCloudflareChatSync,
  createCloudflareFeedWrites,
  createCloudflareGameFeeds,
  createCloudflareGameTransport,
  createCloudflareLeaderboardReads,
  createCloudflarePresenceSync,
  defaultCloudflareGameApi,
  type CloudflareGameApi,
  type CloudflareGameClient,
} from "./createCloudflareGameTransport";

export type CloudflareLeaderboardReads = ReturnType<typeof createCloudflareLeaderboardReads>;

export type CloudflareGameBackend = LiveGameBackend & {
  leaderboard: CloudflareLeaderboardReads;
};

export type CloudflareGameBackendOptions = {
  client: CloudflareGameClient;
  gameId: string;
  userId: string;
  api?: CloudflareGameApi | undefined;
  poseTuning?: PoseSyncTuning | undefined;
};

export function createCloudflareGameBackend(options: CloudflareGameBackendOptions): CloudflareGameBackend {
  const api = options.api ?? defaultCloudflareGameApi();
  const config = { gameId: options.gameId, userId: options.userId };
  return {
    transport: createCloudflareGameTransport(options.client, api, config),
    feeds: createCloudflareGameFeeds(options.client, api, config),
    leaderboard: createCloudflareLeaderboardReads(api, config),
    presenceSync: createCloudflarePresenceSync(options.client, api, config, options.poseTuning),
    ...createCloudflareFeedWrites(options.client, api, config),
    chatSyncFor: (serverId) => createCloudflareChatSync(options.client, api, config, serverId),
  };
}
