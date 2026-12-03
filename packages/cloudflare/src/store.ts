import type { IndexFields } from "./schema";
import { cloneValue, encodeTuple, parseValue, readPath, stringifyValue } from "./values";

/** The one thing the store needs from SQLite: run a statement and get its rows. Durable Object SQLite and bun:sqlite both fit. */
export type SqlDriver = {
  exec(sql: string, ...params: unknown[]): Record<string, unknown>[];
};

export type StoredDocument = Record<string, unknown> & { _id: string; _creationTime: number };

export type IndexRow = { key: Uint8Array; document: StoredDocument };

type UndoEntry = { id: string; previous: { table: string; creationTime: number; body: string } | null };

const ID_ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";

function base32(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ID_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ID_ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

/** Four id characters that name the table, so `normalizeId` can tell a deleted document's table. */
export function tableTag(table: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < table.length; i += 1) hash = Math.imul(hash ^ table.charCodeAt(i), 0x01000193) >>> 0;
  return base32(Uint8Array.of(hash >>> 24, (hash >>> 16) & 255, (hash >>> 8) & 255)).slice(0, 4);
}

export function newDocumentId(table: string): string {
  return base32(crypto.getRandomValues(new Uint8Array(16))) + tableTag(table);
}

function toBytes(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) return new Uint8Array(value);
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  throw new Error("Expected a blob from SQLite");
}

export type TableIndexes = Record<string, Record<string, IndexFields>>;

/**
 * Documents and their index entries in SQLite. Every write goes straight to SQL and is recorded in
 * an undo log, so a call that throws is rolled back with `rollback()` before anything else runs.
 */
export class DocumentStore {
  private readonly sql: SqlDriver;
  private readonly indexes: TableIndexes;
  private undo: UndoEntry[] | null = null;
  private lastCreationTime = 0;
  readonly writtenTables = new Set<string>();

  constructor(sql: SqlDriver, indexes: TableIndexes) {
    this.sql = sql;
    this.indexes = indexes;
  }

  /** Creates the engine tables and rebuilds any index whose definition changed since the last start. */
  init(): void {
    this.sql.exec("CREATE TABLE IF NOT EXISTS _jg_docs (id TEXT PRIMARY KEY, tbl TEXT NOT NULL, ct REAL NOT NULL, body TEXT NOT NULL)");
    this.sql.exec("CREATE INDEX IF NOT EXISTS _jg_docs_tbl ON _jg_docs (tbl, ct, id)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS _jg_idx (tbl TEXT NOT NULL, idx TEXT NOT NULL, key BLOB NOT NULL, id TEXT NOT NULL, PRIMARY KEY (tbl, idx, key))");
    this.sql.exec("CREATE INDEX IF NOT EXISTS _jg_idx_id ON _jg_idx (id)");
    this.sql.exec("CREATE TABLE IF NOT EXISTS _jg_meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)");
    const last = this.sql.exec("SELECT MAX(ct) AS ct FROM _jg_docs")[0]?.["ct"];
    this.lastCreationTime = typeof last === "number" ? last : 0;
    for (const [table, tableIndexes] of Object.entries(this.indexes)) {
      for (const [name, fields] of Object.entries({ by_creation_time: [] as IndexFields, ...tableIndexes })) {
        const signature = JSON.stringify(fields);
        const metaKey = `index:${table}:${name}`;
        const stored = this.sql.exec("SELECT v FROM _jg_meta WHERE k = ?", metaKey)[0]?.["v"];
        if (stored === signature) continue;
        this.sql.exec("DELETE FROM _jg_idx WHERE tbl = ? AND idx = ?", table, name);
        for (const row of this.sql.exec("SELECT id, ct, body FROM _jg_docs WHERE tbl = ?", table)) {
          const document = this.hydrate(row);
          this.sql.exec("INSERT INTO _jg_idx (tbl, idx, key, id) VALUES (?, ?, ?, ?)", table, name, this.indexKey(fields, document), document._id);
        }
        this.sql.exec("INSERT OR REPLACE INTO _jg_meta (k, v) VALUES (?, ?)", metaKey, signature);
      }
    }
  }

  hasTable(table: string): boolean {
    return table in this.indexes;
  }

  indexFields(table: string, index: string): IndexFields {
    if (index === "by_creation_time") return [];
    const fields = this.indexes[table]?.[index];
    if (!fields) throw new Error(`Index ${table}.${index} is not defined in the schema`);
    return fields;
  }

  indexKey(fields: IndexFields, document: StoredDocument): Uint8Array {
    return encodeTuple([...fields.map((field) => readPath(document, field)), document._creationTime, document._id]);
  }

  private hydrate(row: Record<string, unknown>): StoredDocument {
    const body = parseValue(row["body"] as string) as Record<string, unknown>;
    return { ...body, _id: row["id"] as string, _creationTime: row["ct"] as number };
  }

  begin(): void {
    if (this.undo !== null) throw new Error("A transaction is already open");
    this.undo = [];
    this.writtenTables.clear();
  }

  commit(): Set<string> {
    this.undo = null;
    return new Set(this.writtenTables);
  }

  rollback(): void {
    const entries = this.undo ?? [];
    this.undo = null;
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      const { id, previous } = entries[i]!;
      if (previous === null) this.writeRow(id, null);
      else this.writeRow(id, { table: previous.table, creationTime: previous.creationTime, body: previous.body });
    }
    this.writtenTables.clear();
  }

  private requireTransaction(): UndoEntry[] {
    if (this.undo === null) throw new Error("Writes are only allowed inside a mutation");
    return this.undo;
  }

  get(id: string): { table: string; document: StoredDocument } | null {
    const row = this.sql.exec("SELECT id, tbl, ct, body FROM _jg_docs WHERE id = ?", id)[0];
    return row ? { table: row["tbl"] as string, document: this.hydrate(row) } : null;
  }

  private rawRow(id: string): { table: string; creationTime: number; body: string } | null {
    const row = this.sql.exec("SELECT tbl, ct, body FROM _jg_docs WHERE id = ?", id)[0];
    return row ? { table: row["tbl"] as string, creationTime: row["ct"] as number, body: row["body"] as string } : null;
  }

  /** Replaces one document row and its index entries without touching the undo log. */
  private writeRow(id: string, next: { table: string; creationTime: number; body: string } | null): void {
    this.sql.exec("DELETE FROM _jg_idx WHERE id = ?", id);
    if (next === null) {
      this.sql.exec("DELETE FROM _jg_docs WHERE id = ?", id);
      return;
    }
    this.sql.exec("INSERT OR REPLACE INTO _jg_docs (id, tbl, ct, body) VALUES (?, ?, ?, ?)", id, next.table, next.creationTime, next.body);
    const document = { ...(parseValue(next.body) as Record<string, unknown>), _id: id, _creationTime: next.creationTime };
    for (const [name, fields] of Object.entries({ by_creation_time: [] as IndexFields, ...this.indexes[next.table] })) {
      this.sql.exec("INSERT INTO _jg_idx (tbl, idx, key, id) VALUES (?, ?, ?, ?)", next.table, name, this.indexKey(fields, document), id);
    }
  }

  private record(id: string, table: string): void {
    const undo = this.requireTransaction();
    undo.push({ id, previous: this.rawRow(id) });
    this.writtenTables.add(table);
  }

  private nextCreationTime(now: number): number {
    this.lastCreationTime = Math.max(now, this.lastCreationTime + 0.001);
    return this.lastCreationTime;
  }

  insert(table: string, value: Record<string, unknown>, options: { id?: string; creationTime?: number; now: number }): string {
    if (!this.hasTable(table)) throw new Error(`Table ${table} is not defined in the schema`);
    const id = options.id ?? newDocumentId(table);
    if (this.rawRow(id)) throw new Error(`Document ${id} already exists`);
    const { _id: _ignoredId, _creationTime: _ignoredTime, ...body } = value;
    const creationTime = options.creationTime ?? this.nextCreationTime(options.now);
    if (options.creationTime !== undefined) this.lastCreationTime = Math.max(this.lastCreationTime, creationTime);
    this.record(id, table);
    this.writeRow(id, { table, creationTime, body: stringifyValue(cloneValue(body)) });
    return id;
  }

  patch(id: string, fields: Record<string, unknown>): void {
    const current = this.rawRow(id);
    if (!current) throw new Error(`Document ${id} does not exist`);
    const body = parseValue(current.body) as Record<string, unknown>;
    for (const [key, value] of Object.entries(fields)) {
      if (key === "_id" || key === "_creationTime") continue;
      if (value === undefined) delete body[key];
      else body[key] = cloneValue(value);
    }
    this.record(id, current.table);
    this.writeRow(id, { ...current, body: stringifyValue(body) });
  }

  replace(id: string, value: Record<string, unknown>): void {
    const current = this.rawRow(id);
    if (!current) throw new Error(`Document ${id} does not exist`);
    const { _id: _ignoredId, _creationTime: _ignoredTime, ...body } = value;
    this.record(id, current.table);
    this.writeRow(id, { ...current, body: stringifyValue(cloneValue(body)) });
  }

  delete(id: string): void {
    const current = this.rawRow(id);
    if (!current) throw new Error(`Document ${id} does not exist`);
    this.record(id, current.table);
    this.writeRow(id, null);
  }

  /** Up to `limit` index entries in [lower, upper), after `after` when paging, in key order. */
  scan(args: {
    table: string;
    index: string;
    lower: Uint8Array | null;
    upper: Uint8Array | null;
    order: "asc" | "desc";
    after: Uint8Array | null;
    limit: number;
  }): IndexRow[] {
    const clauses = ["i.tbl = ?", "i.idx = ?"];
    const params: unknown[] = [args.table, args.index];
    if (args.lower) {
      clauses.push("i.key >= ?");
      params.push(args.lower);
    }
    if (args.upper) {
      clauses.push("i.key < ?");
      params.push(args.upper);
    }
    if (args.after) {
      clauses.push(args.order === "asc" ? "i.key > ?" : "i.key < ?");
      params.push(args.after);
    }
    const rows = this.sql.exec(
      `SELECT i.key AS key, d.id AS id, d.ct AS ct, d.body AS body FROM _jg_idx i JOIN _jg_docs d ON d.id = i.id WHERE ${clauses.join(" AND ")} ORDER BY i.key ${args.order === "asc" ? "ASC" : "DESC"} LIMIT ?`,
      ...params,
      args.limit,
    );
    return rows.map((row) => ({ key: toBytes(row["key"]), document: this.hydrate(row) }));
  }

  count(table: string): number {
    return Number(this.sql.exec("SELECT COUNT(*) AS n FROM _jg_docs WHERE tbl = ?", table)[0]?.["n"] ?? 0);
  }
}
