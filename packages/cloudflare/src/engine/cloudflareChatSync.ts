import type { FunctionReference } from "../functions";

import type { ChatMessage } from "@jgengine/core/chat/chat";
import type { ChatSendOutcome, ChatSync } from "@jgengine/core/chat/chatContract";

import { watchBackendQuery, type CloudflareGameClient } from "./createCloudflareGameTransport";

/** The two backend functions a game owns for its own chat: a channel's recent messages, and send. */
export interface CloudflareChatFunctions {
  messages: FunctionReference<"query", "public">;
  sendMessage: FunctionReference<"mutation", "public">;
}

/**
 * A game's own backend chat functions on the engine's {@link ChatSync}: one live query per subscribed
 * channel (its recent history, newest last) and one send mutation, through the client's `watchQuery`
 * and `mutation`. No UI hooks, so any runtime can hold it. `mapRow` turns backend rows into
 * {@link ChatMessage} (rows pass through when they already are); `extraArgs` goes into both calls for
 * a game that scopes chat by server or world.
 *
 * @capability backend-chat a game's own backend chat functions as a ChatSync with live channel history and send
 */
export function createCloudflareGameChatSync<TRawRow = ChatMessage>(
  client: CloudflareGameClient,
  functions: CloudflareChatFunctions,
  options?: { mapRow?: (row: TRawRow) => ChatMessage; extraArgs?: Record<string, unknown> },
): ChatSync {
  const mapRow = options?.mapRow ?? ((row: TRawRow) => row as unknown as ChatMessage); // type-escape: rows already shaped as ChatMessage pass through
  const extraArgs = options?.extraArgs ?? {};
  return {
    subscribe(channelId, onChange) {
      return watchBackendQuery(client, functions.messages, { ...extraArgs, channelId }, (rows: TRawRow[]) => rows.map(mapRow), onChange);
    },
    async send(channelId, body) {
      const outcome = (await client.mutation(functions.sendMessage, { ...extraArgs, channelId, body })) as ChatSendOutcome | null | undefined;
      return outcome ?? { ok: true };
    },
  };
}
