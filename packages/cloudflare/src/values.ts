/** Document values: what a table field, a function argument or a result can hold. JSON plus `undefined` for an absent field. */
export type Value = null | boolean | number | string | Value[] | { [key: string]: Value | undefined };

export type Id<TableName extends string> = string & { readonly __tableName: TableName };

type Optionality = "required" | "optional";

export type Validator<T, IsOptional extends Optionality = "required"> = {
  readonly kind: string;
  readonly isOptional: IsOptional;
  readonly check: (value: unknown, path: string) => string | null;
  readonly fields?: Record<string, AnyValidator>;
  readonly table?: string;
  /** Type carrier only; never set at runtime. */
  readonly type?: T;
};

export type AnyValidator = Validator<any, Optionality>;
export type PropertyValidators = Record<string, AnyValidator>;

export type Infer<V> = V extends Validator<infer T, Optionality> ? T : never;

type RequiredKeys<F extends PropertyValidators> = {
  [K in keyof F]: F[K] extends Validator<any, "optional"> ? never : K;
}[keyof F];
type OptionalKeys<F extends PropertyValidators> = Exclude<keyof F, RequiredKeys<F>>;
type Expand<T> = T extends object ? { [K in keyof T]: T[K] } : T;

export type ObjectType<F extends PropertyValidators> = Expand<
  { [K in RequiredKeys<F>]: Infer<F[K]> } & { [K in OptionalKeys<F>]?: Infer<F[K]> }
>;

function make<T, O extends Optionality = "required">(
  kind: string,
  check: (value: unknown, path: string) => string | null,
  extra: { fields?: Record<string, AnyValidator>; table?: string; isOptional?: O } = {},
): Validator<T, O> {
  return { kind, isOptional: (extra.isOptional ?? "required") as O, check, ...(extra.fields ? { fields: extra.fields } : {}), ...(extra.table ? { table: extra.table } : {}) };
}

const typeError = (path: string, expected: string, value: unknown) =>
  `${path || "value"} must be ${expected}, got ${value === null ? "null" : Array.isArray(value) ? "array" : typeof value}`;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function checkFields(fields: PropertyValidators, value: unknown, path: string): string | null {
  if (!isPlainObject(value)) return typeError(path, "an object", value);
  for (const [key, validator] of Object.entries(fields)) {
    const field = value[key];
    if (field === undefined) {
      if (validator.isOptional === "optional") continue;
      return `${path ? `${path}.` : ""}${key} is required`;
    }
    const problem = validator.check(field, path ? `${path}.${key}` : key);
    if (problem) return problem;
  }
  for (const key of Object.keys(value)) {
    if (!(key in fields) && value[key] !== undefined) return `${path ? `${path}.` : ""}${key} is not an allowed field`;
  }
  return null;
}

export const v = {
  string: () => make<string>("string", (x, p) => (typeof x === "string" ? null : typeError(p, "a string", x))),
  number: () => make<number>("number", (x, p) => (typeof x === "number" ? null : typeError(p, "a number", x))),
  float64: () => make<number>("number", (x, p) => (typeof x === "number" ? null : typeError(p, "a number", x))),
  boolean: () => make<boolean>("boolean", (x, p) => (typeof x === "boolean" ? null : typeError(p, "a boolean", x))),
  null: () => make<null>("null", (x, p) => (x === null ? null : typeError(p, "null", x))),
  any: () => make<any>("any", () => null),
  id: <TableName extends string>(table: TableName) =>
    make<Id<TableName>>("id", (x, p) => (typeof x === "string" && x.length > 0 ? null : typeError(p, `an id of ${table}`, x)), { table }),
  literal: <const T extends string | number | boolean>(literal: T) =>
    make<T>("literal", (x, p) => (x === literal ? null : `${p || "value"} must be ${JSON.stringify(literal)}`)),
  array: <V extends AnyValidator>(element: V) =>
    make<Infer<V>[]>("array", (x, p) => {
      if (!Array.isArray(x)) return typeError(p, "an array", x);
      for (let i = 0; i < x.length; i += 1) {
        const problem = element.check(x[i], `${p}[${i}]`);
        if (problem) return problem;
      }
      return null;
    }),
  record: <K extends AnyValidator, V extends AnyValidator>(_key: K, value: V) =>
    make<Record<Infer<K> & string, Infer<V>>>("record", (x, p) => {
      if (!isPlainObject(x)) return typeError(p, "an object", x);
      for (const [key, field] of Object.entries(x)) {
        const problem = value.check(field, p ? `${p}.${key}` : key);
        if (problem) return problem;
      }
      return null;
    }),
  object: <F extends PropertyValidators>(fields: F) =>
    make<ObjectType<F>>("object", (x, p) => checkFields(fields, x, p), { fields }),
  union: <const M extends readonly AnyValidator[]>(...members: M) =>
    make<Infer<M[number]>>("union", (x, p) => {
      const problems = members.map((member) => member.check(x, p));
      return problems.some((problem) => problem === null) ? null : (problems[0] ?? `${p || "value"} matches no allowed shape`);
    }),
  optional: <T>(inner: Validator<T, Optionality>) =>
    make<T, "optional">(inner.kind, (x, p) => (x === undefined ? null : inner.check(x, p)), {
      isOptional: "optional",
      ...(inner.fields ? { fields: inner.fields } : {}),
      ...(inner.table ? { table: inner.table } : {}),
    }),
};

/** Throws the first argument problem, worded for the caller. */
export function assertArgs(validators: PropertyValidators | AnyValidator | undefined, args: unknown, functionName: string): void {
  if (validators === undefined) return;
  const problem = typeof (validators as AnyValidator).check === "function"
    ? (validators as AnyValidator).check(args, "")
    : checkFields(validators as PropertyValidators, args, "");
  if (problem) throw new Error(`Invalid arguments for ${functionName}: ${problem}`);
}

/** An error whose `data` reaches the client intact, for messages a player should read. */
export class BackendError<T extends Value = Value> extends Error {
  readonly data: T;
  constructor(data: T) {
    super(typeof data === "string" ? data : JSON.stringify(data));
    this.name = "BackendError";
    this.data = data;
  }
}

const FLOAT_TAG = "$jgFloat";

/**
 * JSON for document values that keeps what plain JSON loses: `Infinity`, `-Infinity` and `NaN` travel
 * as `{ "$jgFloat": "Infinity" }`. Storage and the sync socket both use it.
 */
export function stringifyValue(value: unknown): string {
  return JSON.stringify(value, (_key, field: unknown) => (typeof field === "number" && !Number.isFinite(field) ? { [FLOAT_TAG]: String(field) } : field));
}

export function parseValue<T = unknown>(text: string): T {
  return JSON.parse(text, (_key, field: unknown) => {
    if (typeof field === "object" && field !== null && !Array.isArray(field)) {
      const tag = (field as Record<string, unknown>)[FLOAT_TAG];
      if (typeof tag === "string" && Object.keys(field).length === 1) return Number(tag);
    }
    return field;
  }) as T;
}

/** Copies a value through JSON semantics, dropping `undefined` fields, so stored and sent values never alias caller objects. */
export function cloneValue<T>(value: T): T {
  return value === undefined ? value : parseValue<T>(stringifyValue(value));
}

const TYPE_ORDER = { missing: 0, null: 1, number: 3, boolean: 4, string: 5, array: 6, object: 7 } as const;

function typeRank(value: unknown): number {
  if (value === undefined) return TYPE_ORDER.missing;
  if (value === null) return TYPE_ORDER.null;
  if (typeof value === "number") return TYPE_ORDER.number;
  if (typeof value === "boolean") return TYPE_ORDER.boolean;
  if (typeof value === "string") return TYPE_ORDER.string;
  if (Array.isArray(value)) return TYPE_ORDER.array;
  return TYPE_ORDER.object;
}

/** Total order over values, the same one index keys sort by: missing < null < numbers < booleans < strings < arrays < objects. */
export function compareValues(a: unknown, b: unknown): number {
  const rankA = typeRank(a);
  const rankB = typeRank(b);
  if (rankA !== rankB) return rankA - rankB;
  if (typeof a === "number" && typeof b === "number") {
    if (Number.isNaN(a) || Number.isNaN(b)) return compareBytes(encodeValue(a), encodeValue(b));
    return a < b ? -1 : a > b ? 1 : 0;
  }
  if (typeof a === "boolean" && typeof b === "boolean") return Number(a) - Number(b);
  if (typeof a === "string" && typeof b === "string") return compareBytes(utf8(a), utf8(b));
  if (Array.isArray(a) && Array.isArray(b)) {
    for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
      const order = compareValues(a[i], b[i]);
      if (order !== 0) return order;
    }
    return a.length - b.length;
  }
  if (rankA === TYPE_ORDER.object) return compareBytes(encodeValue(a), encodeValue(b));
  return 0;
}

const encoder = new TextEncoder();
const utf8 = (text: string) => encoder.encode(text);

export function compareBytes(a: Uint8Array, b: Uint8Array): number {
  const length = Math.min(a.length, b.length);
  for (let i = 0; i < length; i += 1) {
    if (a[i] !== b[i]) return a[i]! - b[i]!;
  }
  return a.length - b.length;
}

/**
 * Order-preserving, self-delimiting bytes for one value: byte order of two encodings equals
 * `compareValues` order, and no encoding is a prefix of another, so a tuple is the concatenation.
 */
export function encodeValue(value: unknown): Uint8Array {
  const out: number[] = [];
  writeValue(out, value);
  return Uint8Array.from(out);
}

export function encodeTuple(values: readonly unknown[]): Uint8Array {
  const out: number[] = [];
  for (const value of values) writeValue(out, value);
  return Uint8Array.from(out);
}

function writeEscaped(out: number[], bytes: Uint8Array): void {
  for (const byte of bytes) {
    out.push(byte);
    if (byte === 0) out.push(0xff);
  }
  out.push(0, 0);
}

function writeValue(out: number[], value: unknown): void {
  const rank = typeRank(value);
  out.push(rank);
  if (rank === TYPE_ORDER.missing || rank === TYPE_ORDER.null) return;
  if (typeof value === "number") {
    const bytes = new Uint8Array(8);
    new DataView(bytes.buffer).setFloat64(0, value === 0 ? 0 : value);
    if (bytes[0]! & 0x80) for (let i = 0; i < 8; i += 1) bytes[i] = ~bytes[i]! & 0xff;
    else bytes[0] = bytes[0]! | 0x80;
    out.push(...bytes);
    return;
  }
  if (typeof value === "boolean") {
    out.push(value ? 1 : 0);
    return;
  }
  if (typeof value === "string") {
    writeEscaped(out, utf8(value));
    return;
  }
  if (Array.isArray(value)) {
    for (const element of value) writeValue(out, element === undefined ? null : element);
    out.push(0);
    return;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, field]) => field !== undefined)
    .sort(([a], [b]) => compareBytes(utf8(a), utf8(b)));
  for (const [key, field] of entries) {
    out.push(TYPE_ORDER.string);
    writeEscaped(out, utf8(key));
    writeValue(out, field);
  }
  out.push(0);
}

/** The smallest byte string greater than every string that starts with `prefix`, or null when none exists. */
export function prefixEnd(prefix: Uint8Array): Uint8Array | null {
  let end = prefix.length;
  while (end > 0 && prefix[end - 1] === 0xff) end -= 1;
  if (end === 0) return null;
  const next = prefix.slice(0, end);
  next[end - 1] = next[end - 1]! + 1;
  return next;
}

/** Reads a field by dotted path (`"highBid.owner"`). */
export function readPath(document: unknown, path: string): unknown {
  let current: unknown = document;
  for (const part of path.split(".")) {
    if (!isPlainObject(current)) return undefined;
    current = current[part];
  }
  return current;
}
