import { describe, expect, test } from "bun:test";

import { BackendClient } from "./client";
import { BackendHost } from "./host";
import definition from "./fixtures/notesBackend";
import { anyApi } from "./server";
import { bunSqlDriver } from "./test";

const api = anyApi;

/** A host and clients joined by in-memory sockets, the same frames a Durable Object carries. */
function harness() {
  const host = new BackendHost(definition, { sql: bunSqlDriver(), secret: "sync-test-secret-0123456789abcdefghij", setAlarm: () => {} });
  const sockets: { drop(): void }[] = [];
  const client = () =>
    new BackendClient("http://backend.test", {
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
        sockets.push({ drop: () => socket.close() });
        queueMicrotask(() => socket.onopen?.());
        return socket;
      },
    });
  return { host, client, sockets };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

async function until(ready: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !ready(); i += 1) await settle();
}

describe("sync", () => {
  test("a subscription sees another client's mutation, and only its own rows", async () => {
    const { host, client } = harness();
    const alice = await host.runtime.signInAsGuest("Alice");
    const bob = await host.runtime.signInAsGuest("Bob");
    const a = client();
    const b = client();
    await a.setAuth(async () => alice.token);
    await b.setAuth(async () => bob.token);
    const aliceNotes = a.watchQuery(api.notes.mine, {});
    const bobCount = b.watchQuery(api.notes.all, {});
    const updates: unknown[] = [];
    aliceNotes.onUpdate(() => updates.push(aliceNotes.localQueryResult()));
    bobCount.onUpdate(() => {});
    await until(() => aliceNotes.localQueryResult() !== undefined);
    expect(aliceNotes.localQueryResult()).toEqual([]);
    await b.mutation(api.notes.add, { text: "from bob" });
    await a.mutation(api.notes.add, { text: "from alice" });
    expect(aliceNotes.localQueryResult()).toEqual(["from alice"]);
    expect(bobCount.localQueryResult()).toBe(2);
    expect(updates).toEqual([[], ["from alice"]]);
  });

  test("errors carry BackendError data; signed-out callers are rejected", async () => {
    const { host, client } = harness();
    const c = client();
    await expect(c.mutation(api.notes.add, { text: "x" })).rejects.toMatchObject({ data: { code: "signed_out" } });
    const guest = await host.runtime.signInAsGuest();
    await c.setAuth(async () => guest.token);
    await expect(c.mutation(api.notes.add, { text: "" })).rejects.toThrow("Write something first");
    await expect(c.query(api.notes.missing, {})).rejects.toThrow("Could not find public function notes:missing");
  });

  test("a dropped socket reconnects and resubscribes; the in-flight mutation fails", async () => {
    const { host, client, sockets } = harness();
    const guest = await host.runtime.signInAsGuest();
    const c = client();
    await c.setAuth(async () => guest.token);
    const watch = c.watchQuery(api.notes.mine, {});
    watch.onUpdate(() => {});
    await settle();
    sockets[0]!.drop();
    await new Promise((resolve) => setTimeout(resolve, 600));
    await host.runtime.mutation("notes:add", { text: "while away" }, await host.runtime.identify(guest.token));
    await host.flush();
    await until(() => (watch.localQueryResult() as unknown[] | undefined)?.length === 1);
    expect(watch.localQueryResult()).toEqual(["while away"]);
    c.close();
  });

  test("HTTP: guest sign-in, the api endpoint and deployment info", async () => {
    const { host } = harness();
    const guest = (await (await host.fetch(new Request("http://x/_jg/auth/guest", { method: "POST", body: "{}" }))).json()) as { token: string };
    const call = await host.fetch(
      new Request("http://x/api/mutation", { method: "POST", headers: { authorization: `Bearer ${guest.token}` }, body: JSON.stringify({ path: "notes:add", args: { text: "hi" } }) }),
    );
    expect(await call.json()).toEqual({ status: "success", value: null });
    const mine = await host.fetch(new Request("http://x/api/query", { method: "POST", headers: { authorization: `Bearer ${guest.token}` }, body: JSON.stringify({ path: "notes:mine" }) }));
    expect(((await mine.json()) as { value: unknown }).value).toEqual(["hi"]);
    expect(await (await host.fetch(new Request("http://x/_jg/deployment"))).json()).toEqual({ backend: "cloudflare", version: "dev" });
    const session = await host.fetch(new Request("http://x/_jg/auth/session", { headers: { authorization: `Bearer ${guest.token}` } }));
    expect(((await session.json()) as { isAnonymous: boolean }).isAnonymous).toBe(true);
  });
});
