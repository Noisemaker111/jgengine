import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileWorldStore } from "./fileWorldStore";

test("hosted worlds round-trip, distinguish a missing file from corrupt JSON", async () => {
  const directory = await mkdtemp(join(tmpdir(), "jgengine-world-"));
  try {
    const path = join(directory, "nested", "world.json");
    const store = fileWorldStore(path);
    expect(await store.load()).toBeNull();
    const record = { snapshot: { entities: [{ id: "hero" }] }, revision: 7 };
    await store.save(record);
    expect(await store.load()).toEqual(record);
    expect(JSON.parse(await readFile(path, "utf8"))).toEqual(record);
    await writeFile(path, "{", "utf8");
    await expect(store.load()).rejects.toThrow(SyntaxError);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
