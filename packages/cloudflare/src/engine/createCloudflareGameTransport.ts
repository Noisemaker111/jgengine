import type { BackendClient } from "../client";
import { anyApi, type FunctionReference } from "../functions";
import type {
  GameRuntimeFeeds,
  JoinServerOutcome,
  GameRuntimePlayerView,
  GameRuntimeServerView,
  GameRuntimeTransport,
  PresencePoseRow,
  PresenceSync,
} from "@jgengine/core/runtime/transport";
import type { ChatMessage } from "@jgengine/core/chat/chat";
import type { ChatSendOutcome, ChatSync } from "@jgengine/core/chat/chatContract";
import { createPoseSyncGate, type PoseSyncTuning } from "@jgengine/core/multiplayer/poseSyncGate";
import { chunkKeyAt } from "@jgengine/core/runtime/worldChunks";
import type { LeaderboardScope } from "@jgengine/core/leaderboard/leaderboard";

/** Structural client seam avoids requiring the engine and game to share a class instance type. */
export type CloudflareGameClient = Pick<BackendClient, "mutation" | "watchQuery">;

export type CloudflareGameTransportConfig = {
  gameId: string;
  userId?: string;
};

export type CloudflareGameApi = {
  runtime: {
    joinServer: FunctionReference<
      "mutation",
      "public",
      {
        gameId: string;
        serverId?: string | undefined;
        mode?: string;
        visibility?: "public" | "private";
        joinCode?: string;
        externalId?: string | undefined;
        sessionId?: string;
      },
      JoinServerOutcome
    >;
    leaveServer: FunctionReference<"mutation", "public", { serverId: string; externalId?: string | undefined; sessionId?: string }, null>;
    runCommand: FunctionReference<
      "mutation",
      "public",
      { serverId: string; command: string; input: unknown; externalId?: string | undefined },
      { ok: true } | { ok: false; reason: string }
    >;
    pushFeedEntry: FunctionReference<
      "mutation",
      "public",
      { serverId: string; action: string; entry: unknown; externalId?: string | undefined },
      null
    >;
    getServer: FunctionReference<"query", "public", { serverId: string; externalId?: string }, unknown>;
    getPlayerProfile: FunctionReference<"query", "public", { gameId: string; externalId?: string }, unknown>;
    getFeed: FunctionReference<
      "query",
      "public",
      { serverId: string; action: string; externalId?: string | undefined },
      unknown[]
    >;
  };
  presence: {
    list: FunctionReference<
      "query",
      "public",
      { serverId: string; externalId?: string | undefined; viewerChunkKey?: string },
      PresencePoseRow[]
    >;
    sync: FunctionReference<
      "mutation",
      "public",
      {
        serverId: string;
        pose?: { x: number; y: number; z: number; rotationY: number; rotationPitch: number };
        sessionId?: string;
        kind?: string;
        label?: string;
        externalId?: string | undefined;
      },
      {
        pose: { x: number; y: number; z: number; rotationY: number; rotationPitch: number };
        lastSeenAt: number;
        displaced: boolean;
      } | null
    >;
    leave: FunctionReference<
      "mutation",
      "public",
      { serverId: string; sessionId?: string; externalId?: string },
      null
    >;
  };
  chat: {
    messages: FunctionReference<
      "query",
      "public",
      { serverId: string; channelId: string; externalId?: string | undefined },
      ChatMessage[]
    >;
    sendMessage: FunctionReference<
      "mutation",
      "public",
      { serverId: string; channelId: string; body: string; externalId?: string | undefined },
      ChatSendOutcome
    >;
  };
  leaderboard: {
    getTop: FunctionReference<
      "query",
      "public",
      { gameId: string; stat: string; scope: LeaderboardScope; serverId?: string; limit?: number },
      { userId: string; value: number }[]
    >;
    getProfile: FunctionReference<
      "query",
      "public",
      { gameId: string; userId: string },
      Record<string, number>
    >;
  };
};

export function defaultCloudflareGameApi(): CloudflareGameApi {
  return anyApi as unknown as CloudflareGameApi;
}

export function createCloudflareGameTransport(
  client: CloudflareGameClient,
  api: { runtime: Pick<CloudflareGameApi["runtime"], "joinServer" | "leaveServer" | "runCommand"> },
  config: CloudflareGameTransportConfig,
): GameRuntimeTransport {
  const joinedServers = new Map<string, Set<string | undefined>>();
  const onPageHide = () => {
    for (const [serverId, sessions] of joinedServers) {
      for (const sessionId of sessions) {
        void client.mutation(api.runtime.leaveServer, { serverId, externalId: config.userId, ...(sessionId === undefined ? {} : { sessionId }) }).catch(() => undefined);
      }
    }
    joinedServers.clear();
    globalThis.removeEventListener?.("pagehide", onPageHide);
  };
  return {
    async joinServer(args) {
      const result = await client.mutation(api.runtime.joinServer, {
        gameId: config.gameId,
        serverId: args.serverId,
        externalId: config.userId,
        ...(args.sessionId === undefined ? {} : { sessionId: args.sessionId }),
      });
      if (result.ok) {
        const sessions = joinedServers.get(result.serverId) ?? new Set<string | undefined>();
        sessions.add(args.sessionId);
        joinedServers.set(result.serverId, sessions);
        globalThis.addEventListener?.("pagehide", onPageHide);
      }
      return result;
    },

    async leaveServer(args) {
      await client.mutation(api.runtime.leaveServer, { ...args, externalId: config.userId });
      const sessions = joinedServers.get(args.serverId);
      if (args.sessionId === undefined) joinedServers.delete(args.serverId);
      else {
        sessions?.delete(args.sessionId);
        if (sessions?.size === 0) joinedServers.delete(args.serverId);
      }
      if (joinedServers.size === 0) globalThis.removeEventListener?.("pagehide", onPageHide);
    },

    async runCommand(args) {
      return await client.mutation(api.runtime.runCommand, { ...args, externalId: config.userId });
    },
  };
}

type ServerQueryResult = {
  _id: string;
  gameId: string;
  memberUserIds: string[];
  revision: number;
  serverState: unknown;
  updatedAt: number;
} | null;

type PlayerProfileQueryResult = {
  userId: string;
  gameId: string;
  playerState: unknown;
  updatedAt: number;
} | null;

export function watchBackendQuery<TArgs extends Record<string, unknown>, TResult, TView>(
  client: CloudflareGameClient,
  query: FunctionReference<"query", "public", TArgs, TResult>,
  args: TArgs,
  toView: (result: TResult) => TView,
  onChange: (view: TView) => void,
): () => void {
  const watch = client.watchQuery(query, args as never);
  const emit = () => {
    const result = watch.localQueryResult();
    if (result !== undefined) onChange(toView(result));
  };
  const unsubscribe = watch.onUpdate(emit);
  emit();
  return unsubscribe;
}

export function createCloudflareGameFeeds(
  client: CloudflareGameClient,
  api: CloudflareGameApi,
  config: CloudflareGameTransportConfig,
): GameRuntimeFeeds {
  return {
    subscribeServer(serverId, onChange) {
      return watchBackendQuery(
        client,
        api.runtime.getServer as FunctionReference<
          "query",
          "public",
          { serverId: string; externalId?: string | undefined },
          ServerQueryResult
        >,
        { serverId, externalId: config.userId },
        (result): GameRuntimeServerView | null =>
          result === null
            ? null
            : {
                serverId: result._id,
                gameId: result.gameId,
                revision: result.revision,
                memberUserIds: result.memberUserIds,
                serverState: result.serverState,
                updatedAt: result.updatedAt,
              },
        onChange,
      );
    },

    subscribePlayer(args, onChange) {
      void args;
      return watchBackendQuery(
        client,
        api.runtime.getPlayerProfile as FunctionReference<
          "query",
          "public",
          { gameId: string; externalId?: string | undefined },
          PlayerProfileQueryResult
        >,
        { gameId: config.gameId, externalId: config.userId },
        (result): GameRuntimePlayerView | null =>
          result === null
            ? null
            : {
                userId: result.userId,
                gameId: result.gameId,
                playerState: result.playerState,
                updatedAt: result.updatedAt,
              },
        onChange,
      );
    },

    subscribeFeed(args, onChange) {
      return watchBackendQuery(
        client,
        api.runtime.getFeed,
        { ...args, externalId: config.userId },
        (entries) => ({ action: args.action, entries }),
        onChange,
      );
    },
  };
}

const DEFAULT_POSE_TUNING: PoseSyncTuning = {
  minIntervalMs: 100,
  heartbeatMs: 5_000,
  positionEpsilon: 0.01,
  verticalEpsilon: 0.01,
  rotationEpsilon: 0.01,
};

/** How long a suppressed pose stream may go quiet before a position-less keep-alive is sent. */
const KEEP_ALIVE_MS = 10_000;

export function createCloudflarePresenceSync(
  client: CloudflareGameClient,
  api: CloudflareGameApi,
  config: CloudflareGameTransportConfig,
  tuning?: PoseSyncTuning,
): PresenceSync {
  const gates = new Map<string, ReturnType<typeof createPoseSyncGate>>();
  const viewerChunks = new Map<string, string>();
  const refreshers = new Map<string, Set<() => void>>();
  const lastSentAt = new Map<string, number>();
  // A pose row outlives its tab unless something ends it; the last unsubscribe and an unload both do.
  const leave = (serverId: string) => {
    void client.mutation(api.presence.leave, { serverId, ...(config.userId === undefined ? {} : { externalId: config.userId }) }).catch(() => undefined);
  };
  const onPageHide = () => {
    for (const serverId of refreshers.keys()) leave(serverId);
  };
  return {
    subscribe(serverId, onChange) {
      let unsubscribe: (() => void) | undefined;
      const refresh = () => {
        unsubscribe?.();
        const viewerChunkKey = viewerChunks.get(serverId);
        unsubscribe = watchBackendQuery(
          client, api.presence.list,
          { serverId, externalId: config.userId, ...(viewerChunkKey === undefined ? {} : { viewerChunkKey }) },
          (rows) => rows, onChange,
        );
      };
      let listeners = refreshers.get(serverId);
      if (listeners === undefined) {
        listeners = new Set();
        if (refreshers.size === 0) globalThis.addEventListener?.("pagehide", onPageHide);
        refreshers.set(serverId, listeners);
      }
      listeners.add(refresh);
      refresh();
      return () => {
        unsubscribe?.();
        listeners.delete(refresh);
        if (listeners.size === 0) {
          refreshers.delete(serverId);
          viewerChunks.delete(serverId);
          gates.delete(serverId);
          lastSentAt.delete(serverId);
          leave(serverId);
          if (refreshers.size === 0) globalThis.removeEventListener?.("pagehide", onPageHide);
        }
      };
    },

    syncPose(serverId, pose) {
      const now = Date.now();
      const viewerChunkKey = chunkKeyAt([pose.x, pose.y, pose.z]);
      if (viewerChunks.get(serverId) !== viewerChunkKey) {
        viewerChunks.set(serverId, viewerChunkKey);
        for (const refresh of refreshers.get(serverId) ?? []) refresh();
      }
      let gate = gates.get(serverId);
      if (gate === undefined) {
        gate = createPoseSyncGate(tuning ?? DEFAULT_POSE_TUNING);
        gates.set(serverId, gate);
      }
      const moved = gate.evaluate(pose, now);
      // The gate drops an unchanged pose, so a standing player would otherwise send nothing at all
      // and the reaper would eventually collect a live session. Keep the row alive without a write.
      const keepAlive = !moved && now - (lastSentAt.get(serverId) ?? 0) >= KEEP_ALIVE_MS;
      if (!moved && !keepAlive) return;
      lastSentAt.set(serverId, now);
      void client
        .mutation(api.presence.sync, {
          serverId,
          ...(moved ? { pose } : {}),
          externalId: config.userId,
        })
        .catch(() => undefined);
    },
  };
}

export function createCloudflareChatSync(
  client: CloudflareGameClient,
  api: CloudflareGameApi,
  config: CloudflareGameTransportConfig,
  serverId: string,
): ChatSync {
  return {
    subscribe(channelId, onChange) {
      return watchBackendQuery(
        client,
        api.chat.messages,
        { serverId, channelId, externalId: config.userId },
        (messages) => messages,
        onChange,
      );
    },

    async send(channelId, body) {
      const outcome = await client.mutation(api.chat.sendMessage, {
        serverId,
        channelId,
        body,
        externalId: config.userId,
      });
      return outcome ?? { ok: true };
    },
  };
}

export function createCloudflareFeedWrites(
  client: CloudflareGameClient,
  api: CloudflareGameApi,
  config: CloudflareGameTransportConfig,
) {
  return {
    async pushFeedEntry(args: { serverId: string; action: string; entry: unknown }) {
      await client.mutation(api.runtime.pushFeedEntry, { ...args, externalId: config.userId });
    },
  };
}

export function createCloudflareLeaderboardReads(api: CloudflareGameApi, config: CloudflareGameTransportConfig) {
  return {
    getTop(args: { stat: string; scope: LeaderboardScope; serverId?: string; limit?: number }) {
      return { query: api.leaderboard.getTop, args: { gameId: config.gameId, ...args } };
    },

    getProfile(userId: string) {
      return { query: api.leaderboard.getProfile, args: { gameId: config.gameId, userId } };
    },
  };
}
