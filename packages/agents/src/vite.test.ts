import { afterEach, describe, expect, test } from "bun:test";
import { webhook } from "./adapters/webhook";
import { readFeed, startVite, stopVites } from "./testFixtures";

afterEach(async () => {
  delete process.env["JGENGINE_DEV_SHARE"];
  await stopVites();
});

describe("vite plugin", () => {
  test("serves the feed as server-sent events from the dev server", async () => {
    const url = await startVite([{ source: "demo", start: (c) => c.emit({ type: "spawn", id: "demo:a", parentId: "demo", model: null, kind: "agent", name: "Ada" }) }]);
    const { frames } = await readFeed(`${url}/feed`);
    expect(frames[0]).toMatchObject({ t: "hello", v: 1 });
    const ids = frames[0]!.t === "hello" ? frames[0]!.entities.map((e) => e.id) : [];
    expect(ids).toEqual(["demo", "demo:a"]);
  });

  test("accepts webhook events only with the source token", async () => {
    const token = "t".repeat(24);
    const url = await startVite([webhook({ source: "my-harness", token })]);
    const post = (auth: string, body: unknown) => fetch(`${url}/ingest/my-harness`, { method: "POST", headers: { authorization: `Bearer ${auth}`, "content-type": "application/json" }, body: JSON.stringify(body) });
    const spawn = { type: "spawn", id: "my-harness:1", parentId: "my-harness", model: "m", kind: "agent", name: "Bot" };
    expect((await post("wrong-token-wrong-token!", spawn)).status).toBe(403);
    const ok = await post(token, [spawn, { type: "status", id: "my-harness:1", status: "working" }, { type: "nonsense" }]);
    expect(await ok.json()).toEqual({ accepted: 2 });
    const { frames } = await readFeed(`${url}/feed`);
    expect(frames[0]).toMatchObject({ t: "hello", entities: [{ id: "my-harness" }, { id: "my-harness:1", status: "working", source: "my-harness" }] });
  });

  test("is off while the dev server is shared publicly", async () => {
    const url = await startVite([]);
    process.env["JGENGINE_DEV_SHARE"] = "1";
    expect((await fetch(`${url}/feed`)).status).toBe(404);
  });
});
