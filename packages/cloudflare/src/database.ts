import type { GenericDataModel, IndexFields, TableNamesIn } from "./schema";
import { newDocumentId, tableTag, type DocumentStore, type StoredDocument } from "./store";
import { compareBytes, compareValues, encodeTuple, encodeValue, prefixEnd, readPath, type Id } from "./values";

type Tail<T extends readonly string[]> = T extends readonly [string, ...infer R extends readonly string[]] ? R : [];

export type FieldTypeFromPath<D, P extends string> = P extends keyof D
  ? D[P]
  : P extends `${infer Head}.${infer Rest}`
    ? Head extends keyof D
      ? FieldTypeFromPath<NonNullable<D[Head]>, Rest> | (undefined extends D[Head] ? undefined : never)
      : undefined
    : undefined;

declare const indexRangeBrand: unique symbol;
export type IndexRange = { readonly [indexRangeBrand]: true };

export interface UpperBoundBuilder<D, F extends string> extends IndexRange {
  lt(field: F, value: FieldTypeFromPath<D, F>): IndexRange;
  lte(field: F, value: FieldTypeFromPath<D, F>): IndexRange;
}

export interface LowerBoundBuilder<D, F extends string> extends UpperBoundBuilder<D, F> {
  gt(field: F, value: FieldTypeFromPath<D, F>): UpperBoundBuilder<D, F>;
  gte(field: F, value: FieldTypeFromPath<D, F>): UpperBoundBuilder<D, F>;
}

export interface IndexRangeBuilder<D, Fields extends readonly string[]> extends LowerBoundBuilder<D, Fields[0]> {
  eq<F extends Fields[0]>(field: F, value: FieldTypeFromPath<D, F>): Fields extends readonly [string] ? IndexRange : IndexRangeBuilder<D, Tail<Fields>>;
}

type WithCreationTime<F extends IndexFields> = F extends readonly ["_creationTime"] ? F : F extends readonly ["_id"] ? F : readonly [...F, "_creationTime"];

export type Expression<T> = { readonly evaluate: (document: Record<string, unknown>) => T };
type ExpressionOrValue<T> = Expression<T> | T;

export interface FilterBuilder<D> {
  field<P extends string>(path: P): Expression<FieldTypeFromPath<D, P>>;
  eq<T>(left: ExpressionOrValue<T>, right: ExpressionOrValue<T>): Expression<boolean>;
  neq<T>(left: ExpressionOrValue<T>, right: ExpressionOrValue<T>): Expression<boolean>;
  lt<T>(left: ExpressionOrValue<T>, right: ExpressionOrValue<T>): Expression<boolean>;
  lte<T>(left: ExpressionOrValue<T>, right: ExpressionOrValue<T>): Expression<boolean>;
  gt<T>(left: ExpressionOrValue<T>, right: ExpressionOrValue<T>): Expression<boolean>;
  gte<T>(left: ExpressionOrValue<T>, right: ExpressionOrValue<T>): Expression<boolean>;
  and(...expressions: ExpressionOrValue<boolean>[]): Expression<boolean>;
  or(...expressions: ExpressionOrValue<boolean>[]): Expression<boolean>;
  not(expression: ExpressionOrValue<boolean>): Expression<boolean>;
}

export type PaginationOptions = {
  numItems: number;
  cursor: string | null;
  maximumRowsRead?: number;
  maximumBytesRead?: number;
  endCursor?: string | null;
  id?: number;
};

export type PaginationResult<T> = {
  page: T[];
  isDone: boolean;
  continueCursor: string;
  /** "SplitRequired" when a pinned page (`endCursor`) hit a read limit before its end; `splitCursor` is where to split it. */
  pageStatus?: "SplitRequired" | null;
  splitCursor?: string | null;
};

export interface Query<D> extends AsyncIterable<D> {
  order(order: "asc" | "desc"): Query<D>;
  filter(predicate: (q: FilterBuilder<D>) => ExpressionOrValue<boolean>): Query<D>;
  collect(): Promise<D[]>;
  take(n: number): Promise<D[]>;
  first(): Promise<D | null>;
  unique(): Promise<D | null>;
  paginate(options: PaginationOptions): Promise<PaginationResult<D>>;
}

/** One table's document and index shapes, so a reader over a wider data model still fits a narrower one. */
export type TableInfo = GenericDataModel[string];

export interface QueryInitializer<Table extends TableInfo> extends Query<Table["document"]> {
  withIndex<I extends keyof Table["indexes"] & string>(
    index: I,
    range?: (q: IndexRangeBuilder<Table["document"], WithCreationTime<Table["indexes"][I]>>) => IndexRange,
  ): Query<Table["document"]>;
  fullTableScan(): Query<Table["document"]>;
}

/** A scheduled job as `ctx.db.system` shows it, the shape Convex gives `_scheduled_functions` rows. */
export type ScheduledFunction = {
  _id: Id<"_scheduled_functions">;
  _creationTime: number;
  name: string;
  args: unknown[];
  scheduledTime: number;
  completedTime?: number;
  state: { kind: "pending" | "inProgress" | "success" | "failed" | "canceled"; error?: string };
};

export interface SystemReader {
  get(id: Id<"_scheduled_functions">): Promise<ScheduledFunction | null>;
  query(table: "_scheduled_functions"): Query<ScheduledFunction>;
}

export interface DatabaseReader<DM extends GenericDataModel> {
  /** Read-only views of engine tables: scheduled jobs (crons excluded). */
  system: SystemReader;
  get<T extends TableNamesIn<DM>>(id: Id<T>): Promise<DM[T]["document"] | null>;
  get<T extends TableNamesIn<DM>>(table: T, id: Id<T>): Promise<DM[T]["document"] | null>;
  query<T extends TableNamesIn<DM>>(table: T): QueryInitializer<DM[T]>;
  normalizeId<T extends TableNamesIn<DM>>(table: T, id: string): Id<T> | null;
}

type WithoutSystemFields<D> = Omit<D, "_id" | "_creationTime">;
type PatchValue<D> = { [K in keyof WithoutSystemFields<D>]?: WithoutSystemFields<D>[K] | undefined };

export interface DatabaseWriter<DM extends GenericDataModel> extends DatabaseReader<DM> {
  insert<T extends TableNamesIn<DM>>(table: T, value: WithoutSystemFields<DM[T]["document"]>): Promise<Id<T>>;
  patch<T extends TableNamesIn<DM>>(id: Id<T>, value: PatchValue<DM[T]["document"]>): Promise<void>;
  patch<T extends TableNamesIn<DM>>(table: T, id: Id<T>, value: PatchValue<DM[T]["document"]>): Promise<void>;
  replace<T extends TableNamesIn<DM>>(id: Id<T>, value: WithoutSystemFields<DM[T]["document"]>): Promise<void>;
  delete<T extends TableNamesIn<DM>>(id: Id<T>): Promise<void>;
  delete<T extends TableNamesIn<DM>>(table: T, id: Id<T>): Promise<void>;
}

type Range = { lower: Uint8Array | null; upper: Uint8Array | null };

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}

/** Turns `q.eq(...).gt(...).lt(...)` into one key range over the index's encoded keys. */
function buildRange(fields: readonly string[], build: ((q: never) => unknown) | undefined, indexName: string): Range {
  const eqValues: unknown[] = [];
  let lower: { op: "gt" | "gte"; field: string; value: unknown } | null = null;
  let upper: { op: "lt" | "lte"; field: string; value: unknown } | null = null;
  const expectField = (field: string, position: number) => {
    if (fields[position] !== field) {
      throw new Error(`Index ${indexName} range must use fields in order; expected ${fields[position] ?? "no more fields"}, got ${field}`);
    }
  };
  const builder = {
    eq(field: string, value: unknown) {
      if (lower || upper) throw new Error(`Index ${indexName}: eq must come before range bounds`);
      expectField(field, eqValues.length);
      eqValues.push(value);
      return builder;
    },
    gt(field: string, value: unknown) {
      expectField(field, eqValues.length);
      lower = { op: "gt", field, value };
      return builder;
    },
    gte(field: string, value: unknown) {
      expectField(field, eqValues.length);
      lower = { op: "gte", field, value };
      return builder;
    },
    lt(field: string, value: unknown) {
      expectField(field, eqValues.length);
      upper = { op: "lt", field, value };
      return builder;
    },
    lte(field: string, value: unknown) {
      expectField(field, eqValues.length);
      upper = { op: "lte", field, value };
      return builder;
    },
  };
  build?.(builder as never);
  const prefix = encodeTuple(eqValues);
  const bounded = (bound: { value: unknown }) => concat(prefix, encodeValue(bound.value));
  const low = lower as { op: "gt" | "gte"; value: unknown } | null;
  const high = upper as { op: "lt" | "lte"; value: unknown } | null;
  return {
    lower: low ? (low.op === "gte" ? bounded(low) : prefixEnd(bounded(low))) : prefix.length > 0 ? prefix : null,
    upper: high ? (high.op === "lt" ? bounded(high) : prefixEnd(bounded(high))) : prefix.length > 0 ? prefixEnd(prefix) : null,
  };
}

function expressionValue(document: Record<string, unknown>, operand: unknown): unknown {
  return typeof operand === "object" && operand !== null && "evaluate" in operand && typeof (operand as Expression<unknown>).evaluate === "function"
    ? (operand as Expression<unknown>).evaluate(document)
    : operand;
}

const filterBuilder: FilterBuilder<Record<string, unknown>> = {
  field: (path) => ({ evaluate: (document) => readPath(document, path) as never }),
  eq: (a, b) => ({ evaluate: (d) => compareValues(expressionValue(d, a), expressionValue(d, b)) === 0 }),
  neq: (a, b) => ({ evaluate: (d) => compareValues(expressionValue(d, a), expressionValue(d, b)) !== 0 }),
  lt: (a, b) => ({ evaluate: (d) => compareValues(expressionValue(d, a), expressionValue(d, b)) < 0 }),
  lte: (a, b) => ({ evaluate: (d) => compareValues(expressionValue(d, a), expressionValue(d, b)) <= 0 }),
  gt: (a, b) => ({ evaluate: (d) => compareValues(expressionValue(d, a), expressionValue(d, b)) > 0 }),
  gte: (a, b) => ({ evaluate: (d) => compareValues(expressionValue(d, a), expressionValue(d, b)) >= 0 }),
  and: (...all) => ({ evaluate: (d) => all.every((e) => expressionValue(d, e) === true) }),
  or: (...all) => ({ evaluate: (d) => all.some((e) => expressionValue(d, e) === true) }),
  not: (e) => ({ evaluate: (d) => expressionValue(d, e) !== true }),
};

const toHex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
const fromHex = (hex: string) => Uint8Array.from(hex.match(/../g) ?? [], (pair) => parseInt(pair, 16));

const BATCH = 128;

type QueryState = {
  table: string;
  index: string;
  range: Range;
  order: "asc" | "desc";
  filters: ((document: Record<string, unknown>) => boolean)[];
  /** How a stored row looks to the caller; null hides it. System tables use it to present Convex's shape. */
  view?: (document: StoredDocument) => StoredDocument | null;
};

class QueryImpl {
  private readonly store: DocumentStore;
  private readonly state: QueryState;
  private readonly onRead: (table: string) => void;

  constructor(store: DocumentStore, state: QueryState, onRead: (table: string) => void) {
    this.store = store;
    this.state = state;
    this.onRead = onRead;
  }

  private with(patch: Partial<QueryState>): QueryImpl {
    return new QueryImpl(this.store, { ...this.state, ...patch }, this.onRead);
  }

  withIndex(index: string, range?: (q: never) => unknown): QueryImpl {
    const fields = index === "by_creation_time" ? ["_creationTime"] : [...this.store.indexFields(this.state.table, index), "_creationTime"];
    return this.with({ index, range: buildRange(fields, range, `${this.state.table}.${index}`) });
  }

  fullTableScan(): QueryImpl {
    return this;
  }

  order(order: "asc" | "desc"): QueryImpl {
    return this.with({ order });
  }

  filter(predicate: (q: FilterBuilder<Record<string, unknown>>) => unknown): QueryImpl {
    const expression = predicate(filterBuilder);
    return this.with({ filters: [...this.state.filters, (document) => expressionValue(document, expression) === true] });
  }

  /** Index entries in order from `after`, filtered, until `visit` returns false or `maxRows` were read. */
  private walk(after: Uint8Array | null, maxRows: number, visit: (document: StoredDocument, key: Uint8Array) => boolean): { exhausted: boolean; lastKey: Uint8Array | null; read: number } {
    this.onRead(this.state.table);
    let cursor = after;
    let read = 0;
    while (read < maxRows) {
      const limit = Math.min(BATCH, maxRows - read);
      const rows = this.store.scan({ ...this.state, ...this.state.range, after: cursor, limit });
      for (const row of rows) {
        read += 1;
        cursor = row.key;
        const document = this.state.view ? this.state.view(row.document) : row.document;
        if (document && this.state.filters.every((matches) => matches(document)) && !visit(document, row.key)) return { exhausted: false, lastKey: cursor, read };
      }
      if (rows.length < limit) return { exhausted: true, lastKey: cursor, read };
    }
    return { exhausted: false, lastKey: cursor, read };
  }

  async take(n: number): Promise<StoredDocument[]> {
    const out: StoredDocument[] = [];
    if (n <= 0) return out;
    this.walk(null, Number.MAX_SAFE_INTEGER, (document) => {
      out.push(document);
      return out.length < n;
    });
    return out;
  }

  async collect(): Promise<StoredDocument[]> {
    return this.take(Number.MAX_SAFE_INTEGER);
  }

  async first(): Promise<StoredDocument | null> {
    return (await this.take(1))[0] ?? null;
  }

  async unique(): Promise<StoredDocument | null> {
    const found = await this.take(2);
    if (found.length > 1) throw new Error(`unique() found more than one document in ${this.state.table}.${this.state.index}`);
    return found[0] ?? null;
  }

  async paginate(options: PaginationOptions): Promise<PaginationResult<StoredDocument>> {
    const end = options.endCursor ? fromHex(options.endCursor) : null;
    if (end) return this.pinnedPage(options, end);
    const page: StoredDocument[] = [];
    let bytes = 0;
    const maxBytes = options.maximumBytesRead ?? Number.MAX_SAFE_INTEGER;
    const start = options.cursor ? fromHex(options.cursor) : null;
    const result = this.walk(start, options.maximumRowsRead ?? Number.MAX_SAFE_INTEGER, (document) => {
      page.push(document);
      bytes += JSON.stringify(document).length;
      return page.length < options.numItems && bytes < maxBytes;
    });
    let isDone = result.exhausted;
    const budget = (options.maximumRowsRead ?? Number.MAX_SAFE_INTEGER) - result.read;
    if (!isDone && page.length >= options.numItems && bytes < maxBytes && budget > 0) {
      isDone = this.walk(result.lastKey, budget, () => false).exhausted;
    }
    return { page, isDone, continueCursor: result.lastKey ? toHex(result.lastKey) : (options.cursor ?? "") };
  }

  /** A page pinned to end at `end` (inclusive), as a reactive client re-reads a page it already has; `numItems` does not apply. */
  private pinnedPage(options: PaginationOptions, end: Uint8Array): PaginationResult<StoredDocument> {
    const { lower, upper } = this.state.range;
    const clamped =
      this.state.order === "asc"
        ? { lower, upper: upper && compareBytes(upper, prefixEnd(end) ?? upper) < 0 ? upper : prefixEnd(end) }
        : { lower: lower && compareBytes(lower, end) > 0 ? lower : end, upper };
    const page: StoredDocument[] = [];
    let bytes = 0;
    const maxBytes = options.maximumBytesRead ?? Number.MAX_SAFE_INTEGER;
    const result = this.with({ range: clamped }).walk(options.cursor ? fromHex(options.cursor) : null, options.maximumRowsRead ?? Number.MAX_SAFE_INTEGER, (document) => {
      page.push(document);
      bytes += JSON.stringify(document).length;
      return bytes < maxBytes;
    });
    const endCursor = options.endCursor!;
    if (result.exhausted) return { page, isDone: false, continueCursor: endCursor, pageStatus: null, splitCursor: null };
    return { page, isDone: false, continueCursor: endCursor, pageStatus: "SplitRequired", splitCursor: result.lastKey ? toHex(result.lastKey) : null };
  }

  async *[Symbol.asyncIterator](): AsyncIterator<StoredDocument> {
    for (const document of await this.collect()) yield document;
  }
}

function tableOfId(store: DocumentStore, id: string, table: string | undefined): string | null {
  const found = store.get(id);
  if (found) return table === undefined || found.table === table ? found.table : null;
  return table !== undefined && id.endsWith(tableTag(table)) ? table : null;
}

export type DatabaseHooks = { onRead: (table: string) => void; now: () => number };

/** `ctx.db` for queries (writable = false) and mutations (writable = true). */
export function createDatabase(store: DocumentStore, hooks: DatabaseHooks, writable: boolean, system = false): DatabaseWriter<GenericDataModel> {
  const hidden = (table: string) => !system && table.startsWith("_");
  const assertUserTable = (table: string) => {
    if (hidden(table) || !store.hasTable(table)) throw new Error(`Table ${table} is not defined in the schema`);
  };
  const assertWritable = () => {
    if (!writable) throw new Error("A query cannot write; use a mutation");
  };
  const resolve = (first: string, second?: unknown): { id: string; table: string | undefined } =>
    typeof second === "string" ? { id: second, table: first } : { id: first, table: undefined };
  const userTableOf = (id: string, table: string | undefined): string => {
    const found = store.get(id);
    if (!found || hidden(found.table) || (table !== undefined && found.table !== table)) throw new Error(`Document ${id} does not exist`);
    return found.table;
  };
  const scheduledView = (document: StoredDocument): StoredDocument | null => {
    if (document["cron"] !== undefined) return null;
    const { state, args, error, ...rest } = document as StoredDocument & { state: string; args: unknown; error?: string };
    return { ...rest, args: [args], state: { kind: state, ...(error !== undefined ? { error } : {}) } } as unknown as StoredDocument;
  };
  const db = {
    system: {
      async get(id: string) {
        const found = store.get(id);
        hooks.onRead("_scheduled_functions");
        return found?.table === "_scheduled_functions" ? scheduledView(found.document) : null;
      },
      query(table: string) {
        if (table !== "_scheduled_functions") throw new Error(`System table ${table} is not readable`);
        return new QueryImpl(store, { table, index: "by_creation_time", range: { lower: null, upper: null }, order: "asc", filters: [], view: scheduledView }, hooks.onRead);
      },
    },
    async get(first: string, second?: string) {
      const { id, table } = resolve(first, second);
      const found = store.get(id);
      if (table !== undefined) hooks.onRead(table);
      if (!found || hidden(found.table) || (table !== undefined && found.table !== table)) return null;
      hooks.onRead(found.table);
      return found.document;
    },
    query(table: string) {
      assertUserTable(table);
      return new QueryImpl(store, { table, index: "by_creation_time", range: { lower: null, upper: null }, order: "asc", filters: [] }, hooks.onRead);
    },
    normalizeId(table: string, id: string) {
      return tableOfId(store, id, table) === table ? id : null;
    },
    async insert(table: string, value: Record<string, unknown>) {
      assertWritable();
      assertUserTable(table);
      return store.insert(table, value, { now: hooks.now() });
    },
    async patch(first: string, second: unknown, third?: Record<string, unknown>) {
      assertWritable();
      const [table, id, value] = typeof second === "string" ? [first, second, third!] : [undefined, first, second as Record<string, unknown>];
      userTableOf(id, table);
      store.patch(id, value);
    },
    async replace(id: string, value: Record<string, unknown>) {
      assertWritable();
      userTableOf(id, undefined);
      store.replace(id, value);
    },
    async delete(first: string, second?: string) {
      assertWritable();
      const { id, table } = resolve(first, second);
      userTableOf(id, table);
      store.delete(id);
    },
  };
  return db as unknown as DatabaseWriter<GenericDataModel>;
}

export { newDocumentId };
