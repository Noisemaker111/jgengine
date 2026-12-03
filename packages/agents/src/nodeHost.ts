import { open, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { FileEntry, FileHost, SqliteReader } from "./local";

type Row = Record<string, unknown>;
interface Statement { all(...params: Array<string | number>): Row[] }
interface Database { prepare(sql: string): Statement; close(): void }

async function openDatabase(path: string): Promise<Database> {
  if (typeof (globalThis as { Bun?: unknown }).Bun !== "undefined") {
    const { Database } = (await import("bun:sqlite" as string)) as { Database: new (path: string, options: object) => Database & { query(sql: string): Statement } };
    const db = new Database(path, { readonly: true });
    return { prepare: (sql) => db.query(sql), close: () => db.close() };
  }
  const { DatabaseSync } = (await import("node:sqlite" as string)) as { DatabaseSync: new (path: string, options: object) => Database };
  return new DatabaseSync(path, { readOnly: true });
}

export function nodeFileHost(home = homedir()): FileHost {
  const entry = async (path: string, name: string): Promise<FileEntry | null> => {
    const info = await stat(path).catch(() => null);
    return info === null ? null : { path, name, isDirectory: info.isDirectory(), mtimeMs: info.mtimeMs, size: info.size };
  };
  return {
    home,
    join: (...parts) => join(...parts),
    stat: (path) => entry(path, path),
    async list(dir) {
      const names = await readdir(dir).catch(() => [] as string[]);
      const entries = await Promise.all(names.map((name) => entry(join(dir, name), name)));
      return entries.filter((e): e is FileEntry => e !== null);
    },
    async read(path, start, end) {
      const handle = await open(path, "r");
      try {
        const buffer = new Uint8Array(Math.max(0, end - start));
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, start);
        return buffer.subarray(0, bytesRead);
      } finally {
        await handle.close();
      }
    },
    async sqlite(path) {
      if ((await stat(path).catch(() => null)) === null) return null;
      const db = await openDatabase(path);
      const reader: SqliteReader = {
        all: (sql, ...params) => db.prepare(sql).all(...params),
        close: () => db.close(),
      };
      return reader;
    },
  };
}
