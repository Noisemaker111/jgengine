import { expect, test } from "bun:test";

import type { ChatMessage } from "@jgengine/core/chat/chat";

import { BackendClient } from "../client";
import { anyApi, getFunctionName, type FunctionReference } from "../functions";
import { BackendHost } from "../host";
import { defineBackend, defineSchema } from "../server";
import { bunSqlDriver } from "../test";
import { createCloudflareGameChatSync } from "./cloudflareChatSync";
import type { CloudflareGameClient } from "./createCloudflareGameTransport";
import { createChatFunctions, createGameServerFunctions, createPresenceFunctions, jgengineTables } from "./server";

/**
 * The two client calls the chat uses, the way the backend client behaves: a watched query holds the latest
 * result and calls back on each update; a mutation resolves with the function's return.
 */
function backendClient() {
  const watches: { name: string; args: Record<string, unknown>; result: unknown; listeners: Set<() => void> }[] = [];
  const mutations: { name: string; args: Record<string, unknown> }[] = [];
  let reply: unknown = null;
  const client = {
    watchQuery(query: FunctionReference<"query">, args: Record<string, unknown>) {
      const watch = { name: getFunctionName(query), args, result: undefined as unknown, listeners: new Set<() => void>() };
      watches.push(watch);
      return {
        localQueryResult: () => watch.result,
        onUpdate(listener: () => void) {
          watch.listeners.add(listener);
          return () => watch.listeners.delete(listener);
        },
        journal: () => undefined,
      };
    },
    async mutation(fn: FunctionReference<"mutation">, args: Record<string, unknown>) {
      mutations.push({ name: getFunctionName(fn), args });
      return reply;
    },
  } as unknown as CloudflareGameClient; // type-escape: the two calls under test, not the whole client
  const push = (index: number, result: unknown) => {
    watches[index]!.result = result;
    for (const listener of watches[index]!.listeners) listener();
  };
  return { client, watches, mutations, push, replyWith: (value: unknown) => void (reply = value) };
}

const functions = { messages: anyApi.worldChat!.messages as FunctionReference<"query">, sendMessage: anyApi.worldChat!.sendMessage as FunctionReference<"mutation"> };
const row = (id: string, body: string): ChatMessage => ({ id, channelId: "world", fromUserId: "alice", body, at: 1 });

test("a channel subscription follows the live query until it is dropped", () => {
  const backend = backendClient();
  const sync = createCloudflareGameChatSync(backend.client, functions, { extraArgs: { worldId: "w1" } });
  const seen: string[][] = [];
  const stop = sync.subscribe("world", (messages) => void seen.push(messages.map((message) => message.body)));
  expect(backend.watches.map((watch) => [watch.name, watch.args])).toEqual([["worldChat:messages", { worldId: "w1", channelId: "world" }]]);
  // Nothing until the query has a result, then every update.
  expect(seen).toEqual([]);
  backend.push(0, [row("1", "hi")]);
  backend.push(0, [row("1", "hi"), row("2", "there")]);
  expect(seen).toEqual([["hi"], ["hi", "there"]]);
  stop();
  backend.push(0, [row("3", "unheard")]);
  expect(seen).toHaveLength(2);
});

test("rows map to messages, and send passes the host's verdict through", async () => {
  const backend = backendClient();
  const sync = createCloudflareGameChatSync<{ key: string; text: string }>(backend.client, functions, {
    mapRow: (raw) => ({ id: raw.key, channelId: "world", fromUserId: "bob", body: raw.text, at: 0 }),
  });
  let latest: readonly ChatMessage[] = [];
  sync.subscribe("world", (messages) => void (latest = messages));
  backend.push(0, [{ key: "k1", text: "mapped" }]);
  expect(latest.map((message) => [message.id, message.body])).toEqual([["k1", "mapped"]]);

  expect(await sync.send("world", "hello")).toEqual({ ok: true });
  backend.replyWith({ ok: false, reason: "slow down" });
  expect(await sync.send("world", "again")).toEqual({ ok: false, reason: "slow down" });
  expect(backend.mutations).toEqual([
    { name: "worldChat:sendMessage", args: { channelId: "world", body: "hello" } },
    { name: "worldChat:sendMessage", args: { channelId: "world", body: "again" } },
  ]);
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

async function until(ready: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !ready(); i += 1) await settle();
}

test("chat sync over the real chat functions delivers a sent message to a subscriber", async () => {
  const definition = defineBackend({
    schema: defineSchema(jgengineTables()),
    functions: {
      runtime: createGameServerFunctions({ auth: "anonymous" }),
      presence: createPresenceFunctions({ auth: "anonymous" }),
      chat: createChatFunctions({ auth: "anonymous" }),
    },
  });
  const host = new BackendHost(definition, { sql: bunSqlDriver(), secret: "chat-sync-test-secret-0123456789abcdef", setAlarm: () => {} });
  const client = new BackendClient("http://backend.test", {
    webSocket: () => {
      const socket = {
        readyState: 1,
        onopen: null as (() => void) | null,
        onclose: null as (() => void) | null,
        onerror: null as (() => void) | null,
        onmessage: null as ((event: { data: unknown }) => void) | null,
        send: (text: string) => connection.message(text),
        close: () => {
          connection.close();
          queueMicrotask(() => socket.onclose?.());
        },
      };
      const connection = host.connect({ send: (text) => queueMicrotask(() => socket.onmessage?.({ data: text })), close: () => socket.close() });
      queueMicrotask(() => socket.onopen?.());
      return socket;
    },
  });

  const joined = await client.mutation(anyApi.runtime.joinServer, { gameId: "demo", externalId: "alice" });
  expect(joined.ok).toBe(true);
  const serverId = joined.serverId as string;

  const sync = createCloudflareGameChatSync(client, { messages: anyApi.chat.messages, sendMessage: anyApi.chat.sendMessage }, { extraArgs: { serverId, externalId: "alice" } });
  const heard: ChatMessage[][] = [];
  const stop = sync.subscribe("lobby", (messages) => void heard.push([...messages]));
  await until(() => heard.length > 0);
  expect(heard.at(-1)).toEqual([]);

  expect(await sync.send("lobby", "hello over the wire")).toEqual({ ok: true });
  await until(() => (heard.at(-1)?.length ?? 0) === 1);
  expect(heard.at(-1)).toMatchObject([{ channelId: "lobby", fromUserId: "alice", body: "hello over the wire" }]);

  stop();
  client.close();
});
