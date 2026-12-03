import type { ChatSync } from "@jgengine/core/chat/chatContract";
import { createCloudflareGameChatSync } from "@jgengine/cloudflare/engine/cloudflareChatSync";
import type { CloudflareGameClient } from "@jgengine/cloudflare/engine/createCloudflareGameTransport";
import { api } from "@llmville/backend/src/api";

/** The shared world's chat on the engine's ChatSync, over the world's own backend functions. */
export function worldChatSync(client: CloudflareGameClient): ChatSync {
  return createCloudflareGameChatSync(client, {
    messages: api.multiplayer.worldChat.messages,
    sendMessage: api.multiplayer.worldChat.sendMessage,
  });
}
