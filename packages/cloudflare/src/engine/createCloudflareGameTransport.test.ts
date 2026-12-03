import { expect, test } from "bun:test";

import { BackendClient } from "../client";
import { getFunctionName, type FunctionReference } from "../functions";
import { BackendHost } from "../host";
import { defineBackend, defineSchema } from "../server";
import { bunSqlDriver } from "../test";
import { createCloudflareGameBackend } from "./createCloudflareGameBackend";
import { createCloudflareGameTransport, createCloudflarePresenceSync, defaultCloudflareGameApi, type CloudflareGameClient } from "./createCloudflareGameTransport";
import { createChatFunctions, createGameServerFunctions, createPresenceFunctions, jgengineTables } from "./server";

test("unload leaves each session the transport still holds, and only those", async () => {
  const calls: Record<string, unknown>[] = [];
  const api = defaultCloudflareGameApi();
  const client = {
    mutation: async (ref: unknown, args: Record<string, unknown>) => {
      calls.push({ ref: ref === api.runtime.joinServer ? "join" : "leave", ...args });
      return { ok: true, serverId: "srv", isNew: false };
    },
  } as unknown as CloudflareGameClient;
  const transport = createCloudflareGameTransport(client, api, { gameId: "demo", userId: "alice" });
  await transport.joinServer({ gameId: "demo", sessionId: "a" });
  await transport.joinServer({ gameId: "demo", sessionId: "b" });
  await transport.leaveServer({ serverId: "srv", sessionId: "a" });
  calls.length = 0;
  globalThis.dispatchEvent(new Event("pagehide"));
  expect(calls).toEqual([{ ref: "leave", serverId: "srv", externalId: "alice", sessionId: "b" }]);
});

test("presence leaves its row when the last subscriber goes and on unload", () => {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const api = defaultCloudflareGameApi();
  // type-escape: a stub of the two client calls under test
  const client: CloudflareGameClient = {
    mutation: async (ref: FunctionReference<"mutation">, args?: Record<string, unknown>) => {
      calls.push({ fn: getFunctionName(ref), args: args ?? {} });
      return null;
    },
    watchQuery: () => ({ onUpdate: () => () => undefined, localQueryResult: () => undefined, journal: () => undefined }),
  } as unknown as CloudflareGameClient;
  const presence = createCloudflarePresenceSync(client, api, { gameId: "demo", userId: "alice" });
  const first = presence.subscribe("srv", () => undefined);
  const second = presence.subscribe("srv", () => undefined);
  first();
  expect(calls).toEqual([]);
  globalThis.dispatchEvent(new Event("pagehide"));
  expect(calls).toEqual([{ fn: "presence:leave", args: { serverId: "srv", externalId: "alice" } }]);
  calls.length = 0;
  second();
  expect(calls).toEqual([{ fn: "presence:leave", args: { serverId: "srv", externalId: "alice" } }]);
  calls.length = 0;
  globalThis.dispatchEvent(new Event("pagehide"));
  expect(calls).toEqual([]);
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

async function until(ready: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !ready(); i += 1) await settle();
}

/** A host serving the real engine functions and a client joined to it by in-memory sockets. */
function engineClient() {
  const definition = defineBackend({
    schema: defineSchema(jgengineTables()),
    functions: {
      runtime: createGameServerFunctions({ auth: "anonymous" }),
      presence: createPresenceFunctions({ auth: "anonymous" }),
      chat: createChatFunctions({ auth: "anonymous" }),
    },
  });
  const host = new BackendHost(definition, { sql: bunSqlDriver(), secret: "transport-test-secret-0123456789abcdef", setAlarm: () => {} });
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
  return { host, client };
}

test("the real backend modules drive join, a live server feed, commands and chat end to end", async () => {
  const { client } = engineClient();
  const backend = createCloudflareGameBackend({ client, gameId: "demo", userId: "alice" });

  const joined = await backend.transport.joinServer({ gameId: "demo", sessionId: "tab-1" });
  expect(joined.ok).toBe(true);
  if (!joined.ok) throw new Error("join failed");

  const views: ({ serverId: string; gameId: string; memberUserIds: string[] } | null)[] = [];
  const stop = backend.feeds.subscribeServer(joined.serverId, (view) => void views.push(view));
  await until(() => views.length > 0);
  expect(views.at(-1)).toMatchObject({ serverId: joined.serverId, gameId: "demo", memberUserIds: ["alice"] });

  expect(await backend.transport.runCommand({ serverId: joined.serverId, command: "engine.ping", input: {} })).toEqual({ ok: true });

  const chat = backend.chatSyncFor(joined.serverId);
  const heard: string[][] = [];
  const stopChat = chat.subscribe("world", (messages) => void heard.push(messages.map((message) => message.body)));
  expect(await chat.send("world", "hello there")).toEqual({ ok: true });
  await until(() => heard.some((bodies) => bodies.includes("hello there")));
  expect(heard.at(-1)).toEqual(["hello there"]);

  stopChat();
  stop();
  await backend.transport.leaveServer({ serverId: joined.serverId, sessionId: "tab-1" });
  client.close();
});
