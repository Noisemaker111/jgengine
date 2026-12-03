import { expect, test } from "bun:test";
import { newDb } from "pg-mem";
import { ensureSchema, type SqlPool } from "./sqlPersistence";
import { sqlWorldStore } from "./sqlWorldStore";

test("hosted world records round-trip without crossing world IDs", async () => {
  const db = newDb();
  const { Pool } = db.adapters.createPg();
  const pool = new Pool() as unknown as SqlPool;
  await ensureSchema(pool);
  const store = sqlWorldStore(pool, "world-1");
  const other = sqlWorldStore(pool, "world-2");
  expect(await store.load()).toBeNull();
  const record = { snapshot: { entities: [{ id: "hero" }] }, revision: 4 };
  await store.save(record);
  expect(await other.load()).toBeNull();
  const otherRecord = { snapshot: { entities: [{ id: "guest" }] }, revision: 9 };
  await other.save(otherRecord);
  expect(await store.load()).toEqual(record);
  expect(await other.load()).toEqual(otherRecord);
});
