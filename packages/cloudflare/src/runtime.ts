import { hashPassword, signHs256, verifyHs256, verifyPassword, verifyRs256, type JwtIssuer } from "./crypto";
import { createDatabase, type DatabaseReader, type DatabaseWriter } from "./database";
import {
  collectFunctions,
  getFunctionName,
  type ActionCtx,
  type AnyFunctionReference,
  type AnyRegisteredFunction,
  type Auth,
  type Crons,
  type HttpRouter,
  type Scheduler,
  type UserIdentity,
} from "./functions";
import type { AnyTables, GenericDataModel, IndexFields, SchemaDefinition } from "./schema";
import { DocumentStore, type SqlDriver, type StoredDocument } from "./store";
import { assertArgs, BackendError, cloneValue, encodeTuple, prefixEnd } from "./values";

export type BackendAuthOptions = {
  /** Extra RS256 issuers whose tokens identify callers; a function is read per call, so it can use `process.env`. */
  issuers?: readonly JwtIssuer[] | (() => readonly JwtIssuer[]);
  /** Verifies password hashes imported from another system; they are rewritten to PBKDF2 on the next sign-in. */
  verifyLegacyPassword?: (password: string, stored: string) => Promise<boolean>;
};

export type BackendDefinition = {
  schema: SchemaDefinition<AnyTables>;
  functions: Record<string, unknown>;
  crons?: Crons;
  http?: HttpRouter;
  auth?: BackendAuthOptions;
  /** Crons pause after this long without a client; one-shot jobs still run. Default 10 minutes. */
  idleAfterMs?: number;
};

export function defineBackend<D extends BackendDefinition>(definition: D): D {
  return definition;
}

const SYSTEM_INDEXES: Record<string, Record<string, IndexFields>> = {
  _scheduled_functions: { by_state_time: ["state", "scheduledTime"], by_cron: ["cron"] },
  _accounts: { by_email: ["email"] },
  _sessions: { by_account: ["accountId"] },
};

export const SESSION_ISSUER = "jgengine";
const SESSION_TTL_MS = 30 * 24 * 3600 * 1000;
const JOB_RETENTION_MS = 24 * 3600 * 1000;
const DEFAULT_IDLE_MS = 10 * 60 * 1000;

export type CallOptions = { allowInternal?: boolean };

export type AccountSession = { token: string; accountId: string; isAnonymous: boolean; email?: string; name?: string; expiresAt: number };

type JobDocument = StoredDocument & {
  name: string;
  args: Record<string, unknown>;
  scheduledTime: number;
  state: "pending" | "inProgress" | "success" | "failed" | "canceled";
  cron?: string;
  intervalMs?: number;
  completedTime?: number;
  error?: string;
};

export class FunctionNotFoundError extends Error {}

/**
 * One backend's functions over one SQLite database. Every call that reads or writes runs alone, in
 * arrival order, so a mutation sees a stable database and its writes land together or not at all.
 */
export class BackendRuntime {
  readonly store: DocumentStore;
  private readonly definition: BackendDefinition;
  private readonly functions: Map<string, AnyRegisteredFunction>;
  private readonly secret: string;
  private readonly now: () => number;
  private readonly onCommit: (tables: Set<string>) => void;
  private chain: Promise<unknown> = Promise.resolve();
  private lastActivity: number;

  constructor(
    definition: BackendDefinition,
    options: { sql: SqlDriver; secret: string; now?: () => number; onCommit?: (tables: Set<string>) => void },
  ) {
    this.definition = definition;
    this.functions = collectFunctions(definition.functions);
    this.secret = options.secret;
    this.now = options.now ?? Date.now;
    this.onCommit = options.onCommit ?? (() => {});
    const indexes: Record<string, Record<string, IndexFields>> = { ...SYSTEM_INDEXES };
    for (const [table, definitionOfTable] of Object.entries(definition.schema.tables)) indexes[table] = definitionOfTable.indexes;
    this.store = new DocumentStore(options.sql, indexes);
    this.lastActivity = this.now();
    if (options.secret.length < 32) throw new Error("JG_AUTH_SECRET must be at least 32 characters");
  }

  init(): void {
    this.store.init();
    this.transact(() => this.syncCrons());
  }

  /** Runs `work` after every call queued before it has finished. */
  private exclusive<T>(work: () => Promise<T>): Promise<T> {
    const run = this.chain.then(work, work);
    this.chain = run.catch(() => undefined);
    return run;
  }

  private system(): DatabaseWriter<GenericDataModel> {
    return createDatabase(this.store, { onRead: () => {}, now: this.now }, true, true);
  }

  /** Synchronous engine bookkeeping in its own transaction. */
  private transact<T>(work: () => T): T {
    this.store.begin();
    try {
      const result = work();
      this.finish(this.store.commit());
      return result;
    } catch (error) {
      this.store.rollback();
      throw error;
    }
  }

  private finish(tables: Set<string>): void {
    if (tables.size > 0) this.onCommit(tables);
  }

  touch(): void {
    this.lastActivity = this.now();
  }

  isIdle(): boolean {
    return this.now() - this.lastActivity > (this.definition.idleAfterMs ?? DEFAULT_IDLE_MS);
  }

  private lookup(name: string, kind: AnyRegisteredFunction["kind"], options: CallOptions): AnyRegisteredFunction {
    const fn = this.functions.get(name);
    if (!fn || (fn.visibility === "internal" && !options.allowInternal)) throw new FunctionNotFoundError(`Could not find public function ${name}`);
    if (fn.kind !== kind) throw new FunctionNotFoundError(`${name} is a ${fn.kind}, not a ${kind}`);
    return fn;
  }

  private authFor(identity: UserIdentity | null): Auth {
    return { getUserIdentity: async () => (identity ? { ...identity } : null) };
  }

  private schedulerIn(insert: (job: Omit<JobDocument, "_id" | "_creationTime">) => Promise<string>, cancel: (id: string) => Promise<void>): Scheduler {
    const schedule = async (time: number, reference: AnyFunctionReference, args: unknown) => {
      const name = getFunctionName(reference);
      const fn = this.functions.get(name);
      if (!fn || (fn.kind !== "mutation" && fn.kind !== "action")) throw new Error(`Cannot schedule ${name}: only mutations and actions can be scheduled`);
      return insert({ name, args: cloneValue((args ?? {}) as Record<string, unknown>), scheduledTime: time, state: "pending" }) as never;
    };
    return {
      runAfter: (delayMs, reference, args) => schedule(this.now() + Math.max(0, delayMs), reference, args),
      runAt: (timestamp, reference, args) => schedule(typeof timestamp === "number" ? timestamp : timestamp.getTime(), reference, args),
      cancel: (id) => cancel(id),
    };
  }

  private mutationScheduler(): Scheduler {
    const db = this.system();
    return this.schedulerIn(
      (job) => db.insert("_scheduled_functions", job as never),
      async (id) => {
        const job = (await db.get(id as never)) as JobDocument | null;
        if (job && job.state === "pending") await db.patch(id as never, { state: "canceled", completedTime: this.now() } as never);
      },
    );
  }

  private actionCtx(identity: UserIdentity | null): ActionCtx {
    const scheduler = this.schedulerIn(
      (job) => this.exclusive(async () => this.transact(() => this.store.insert("_scheduled_functions", job, { now: this.now() }))),
      (id) =>
        this.exclusive(async () =>
          this.transact(() => {
            const job = this.store.get(id);
            if (job && job.document["state"] === "pending") this.store.patch(id, { state: "canceled", completedTime: this.now() });
          }),
        ),
    );
    return {
      auth: this.authFor(identity),
      scheduler,
      runQuery: (reference, args) => this.query(getFunctionName(reference), args, identity, { allowInternal: true }).then((result) => result.value as never),
      runMutation: (reference, args) => this.mutation(getFunctionName(reference), args, identity, { allowInternal: true }) as never,
      runAction: (reference, args) => this.action(getFunctionName(reference), args, identity, { allowInternal: true }) as never,
    };
  }

  /** A query's result and the tables it read, which decide when a subscription re-runs. */
  query(name: string, args: unknown, identity: UserIdentity | null, options: CallOptions = {}): Promise<{ value: unknown; tables: Set<string> }> {
    return this.exclusive(async () => {
      const fn = this.lookup(name, "query", options);
      assertArgs(fn.args, args ?? {}, name);
      const tables = new Set<string>();
      const db = createDatabase(this.store, { onRead: (table) => tables.add(table), now: this.now }, false);
      const value = await fn.handler({ db, auth: this.authFor(identity) }, args ?? {});
      return { value: toResult(value), tables };
    });
  }

  mutation(name: string, args: unknown, identity: UserIdentity | null, options: CallOptions = {}): Promise<unknown> {
    return this.exclusive(async () => {
      const fn = this.lookup(name, "mutation", options);
      assertArgs(fn.args, args ?? {}, name);
      return this.runMutationHandler(fn, args ?? {}, identity);
    });
  }

  private async runMutationHandler(fn: AnyRegisteredFunction, args: unknown, identity: UserIdentity | null, beforeCommit?: () => void): Promise<unknown> {
    return this.inTransaction(async ({ db, scheduler }) => {
      const value = toResult(await fn.handler({ db, auth: this.authFor(identity), scheduler }, args));
      beforeCommit?.();
      return value;
    });
  }

  private async inTransaction<T>(work: (ctx: { db: DatabaseWriter<GenericDataModel>; scheduler: Scheduler }) => Promise<T>): Promise<T> {
    this.store.begin();
    try {
      const db = createDatabase(this.store, { onRead: () => {}, now: this.now }, true);
      const value = await work({ db, scheduler: this.mutationScheduler() });
      this.finish(this.store.commit());
      return value;
    } catch (error) {
      this.store.rollback();
      throw error;
    }
  }

  /** Database work as one mutation, outside any function: tests, imports and tools. */
  transaction<T>(
    work: (ctx: { db: DatabaseWriter<GenericDataModel>; auth: Auth; scheduler: Scheduler }) => Promise<T>,
    identity: UserIdentity | null = null,
  ): Promise<T> {
    return this.exclusive(() => this.inTransaction(({ db, scheduler }) => work({ db, auth: this.authFor(identity), scheduler })));
  }

  /** Database reads as one query, outside any function: tests and tools. */
  read<T>(work: (ctx: { db: DatabaseReader<GenericDataModel>; auth: Auth }) => Promise<T>, identity: UserIdentity | null = null): Promise<T> {
    return this.exclusive(async () => work({ db: createDatabase(this.store, { onRead: () => {}, now: this.now }, false), auth: this.authFor(identity) }));
  }

  async action(name: string, args: unknown, identity: UserIdentity | null, options: CallOptions = {}): Promise<unknown> {
    const fn = this.lookup(name, "action", options);
    assertArgs(fn.args, args ?? {}, name);
    return toResult(await fn.handler(this.actionCtx(identity), args ?? {}));
  }

  /** The game's own HTTP routes; null when none matches. */
  async http(request: Request, identity: UserIdentity | null): Promise<Response | null> {
    const route = this.definition.http?.lookup(new URL(request.url).pathname, request.method);
    if (!route) return null;
    return route.handler.handler(this.actionCtx(identity), request);
  }

  private syncCrons(): void {
    const crons = this.definition.crons?.jobs ?? [];
    const db = this.store;
    const existing = new Map<string, StoredDocument>();
    for (const row of db.scan({ table: "_scheduled_functions", index: "by_cron", lower: Uint8Array.of(5), upper: Uint8Array.of(6), order: "asc", after: null, limit: 10_000 })) {
      existing.set(row.document["cron"] as string, row.document);
    }
    const now = this.now();
    for (const cron of crons) {
      const name = getFunctionName(cron.reference);
      if (!this.functions.has(name)) throw new Error(`Cron ${cron.name} calls ${name}, which is not a registered function`);
      const row = existing.get(cron.name);
      existing.delete(cron.name);
      const fields = { name, args: cloneValue(cron.args), intervalMs: cron.intervalMs, cron: cron.name };
      if (row) {
        const scheduledTime = Math.min(row["scheduledTime"] as number, now + cron.intervalMs);
        db.patch(row._id, { ...fields, state: "pending", scheduledTime });
      } else {
        db.insert("_scheduled_functions", { ...fields, state: "pending", scheduledTime: now + cron.intervalMs }, { now });
      }
    }
    for (const row of existing.values()) db.delete(row._id);
  }

  private dueJobs(limit: number): JobDocument[] {
    const now = this.now();
    const idle = this.isIdle();
    const rows = this.store.scan({
      table: "_scheduled_functions",
      index: "by_state_time",
      lower: keyPrefix("pending"),
      upper: keyUpTo("pending", now),
      order: "asc",
      after: null,
      limit: limit * 4,
    });
    return rows.map((row) => row.document as JobDocument).filter((job) => !(idle && job.cron)).slice(0, limit);
  }

  /** When the next job is due, or null when nothing is waiting. */
  nextWakeAt(): number | null {
    const idle = this.isIdle();
    const rows = this.store.scan({ table: "_scheduled_functions", index: "by_state_time", lower: keyPrefix("pending"), upper: keyPrefixEnd("pending"), order: "asc", after: null, limit: 512 });
    for (const row of rows) {
      if (idle && row.document["cron"]) continue;
      return row.document["scheduledTime"] as number;
    }
    return null;
  }

  /** Runs every job due now, each in its own transaction, and returns how many ran. */
  async runDueJobs(maxJobs = 256): Promise<number> {
    let ran = 0;
    while (ran < maxJobs) {
      const job = await this.exclusive(async () => this.dueJobs(1)[0] ?? null);
      if (!job) break;
      await this.runJob(job);
      ran += 1;
    }
    if (ran > 0) await this.exclusive(async () => this.pruneJobs());
    return ran;
  }

  private settle(job: JobDocument, failed: string | null): Record<string, unknown> {
    const now = this.now();
    if (job.cron) return { state: "pending", scheduledTime: now + (job.intervalMs ?? 1000), error: failed ?? undefined };
    return failed === null ? { state: "success", completedTime: now } : { state: "failed", completedTime: now, error: failed };
  }

  private async runJob(job: JobDocument): Promise<void> {
    const fn = this.functions.get(job.name);
    if (!fn) {
      await this.exclusive(async () => this.transact(() => this.store.patch(job._id, this.settle(job, `Function ${job.name} no longer exists`))));
      return;
    }
    if (fn.kind === "mutation") {
      await this.exclusive(async () => {
        const current = this.store.get(job._id);
        if (!current || current.document["state"] !== "pending") return;
        try {
          await this.runMutationHandler(fn, job.args, null, () => this.store.patch(job._id, this.settle(job, null)));
        } catch (error) {
          console.error(`Scheduled ${job.name} failed:`, error);
          this.transact(() => this.store.patch(job._id, this.settle(job, errorMessage(error))));
        }
      });
      return;
    }
    const claimed = await this.exclusive(async () =>
      this.transact(() => {
        const current = this.store.get(job._id);
        if (!current || current.document["state"] !== "pending") return false;
        this.store.patch(job._id, { state: "inProgress" });
        return true;
      }),
    );
    if (!claimed) return;
    let failure: string | null = null;
    try {
      await fn.handler(this.actionCtx(null), job.args);
    } catch (error) {
      console.error(`Scheduled ${job.name} failed:`, error);
      failure = errorMessage(error);
    }
    await this.exclusive(async () => this.transact(() => this.store.patch(job._id, this.settle(job, failure))));
  }

  private pruneJobs(): void {
    const cutoff = this.now() - JOB_RETENTION_MS;
    this.transact(() => {
      for (const state of ["success", "failed", "canceled"] as const) {
        for (const row of this.store.scan({ table: "_scheduled_functions", index: "by_state_time", lower: keyPrefix(state), upper: keyUpTo(state, cutoff), order: "asc", after: null, limit: 100 })) {
          this.store.delete(row.document._id);
        }
      }
    });
  }

  /** Pending and past jobs, for tests and tools. */
  scheduledJobs(): JobDocument[] {
    return this.store.scan({ table: "_scheduled_functions", index: "by_creation_time", lower: null, upper: null, order: "asc", after: null, limit: 100_000 }).map((row) => row.document as JobDocument);
  }

  // Accounts

  async identify(token: string | null): Promise<UserIdentity | null> {
    if (!token) return null;
    const now = this.now();
    const session = await verifyHs256(token, this.secret, now);
    if (session) {
      if (session.iss !== SESSION_ISSUER || typeof session["sid"] !== "string" || typeof session.sub !== "string") return null;
      const row = this.store.get(session["sid"] as string);
      if (!row || row.table !== "_sessions" || row.document["accountId"] !== session.sub || (row.document["expiresAt"] as number) <= now) return null;
      const account = this.store.get(session.sub);
      if (!account) return null;
      return accountIdentity(account.document);
    }
    const issuers = this.definition.auth?.issuers;
    const claims = await verifyRs256(token, (typeof issuers === "function" ? issuers() : issuers) ?? [], now);
    if (!claims || typeof claims.sub !== "string" || typeof claims.iss !== "string") return null;
    return { ...claims, subject: claims.sub, issuer: claims.iss, tokenIdentifier: `${claims.iss}|${claims.sub}` };
  }

  private async issueSession(account: StoredDocument): Promise<AccountSession> {
    const now = this.now();
    const expiresAt = now + SESSION_TTL_MS;
    const sessionId = this.store.insert("_sessions", { accountId: account._id, createdAt: now, expiresAt }, { now });
    const token = await signHs256({ iss: SESSION_ISSUER, sub: account._id, sid: sessionId, iat: Math.floor(now / 1000), exp: Math.floor(expiresAt / 1000) }, this.secret);
    return {
      token,
      accountId: account._id,
      isAnonymous: account["isAnonymous"] === true,
      ...(typeof account["email"] === "string" ? { email: account["email"] } : {}),
      ...(typeof account["name"] === "string" ? { name: account["name"] } : {}),
      expiresAt,
    };
  }

  /** Account work: hashing happens outside the queue, the writes inside one transaction. */
  private accountTransaction<T>(work: () => Promise<T>): Promise<T> {
    return this.exclusive(async () => {
      this.store.begin();
      try {
        const result = await work();
        this.finish(this.store.commit());
        return result;
      } catch (error) {
        this.store.rollback();
        throw error;
      }
    });
  }

  signInAsGuest(name = "Guest"): Promise<AccountSession> {
    return this.accountTransaction(async () => {
      const now = this.now();
      const id = this.store.insert("_accounts", { isAnonymous: true, name, createdAt: now }, { now });
      return this.issueSession(this.store.get(id)!.document);
    });
  }

  private accountByEmail(email: string): StoredDocument | null {
    const found = this.store.scan({ table: "_accounts", index: "by_email", lower: keyPrefix(email), upper: keyPrefixEnd(email), order: "asc", after: null, limit: 1 });
    return found[0]?.document ?? null;
  }

  /** Signs up with email and password; a guest who signs up keeps their account id and everything keyed by it. */
  async signUp(args: { email: string; password: string; name?: string }, current: UserIdentity | null): Promise<AccountSession> {
    const email = normalizeEmail(args.email);
    if (args.password.length < 8) throw new BackendError("Password must be at least 8 characters");
    const passwordHash = await hashPassword(args.password);
    return this.accountTransaction(async () => {
      if (this.accountByEmail(email)) throw new BackendError("An account with this email already exists");
      const now = this.now();
      const name = args.name?.trim() || email.split("@")[0]!;
      if (current?.issuer === SESSION_ISSUER && current.isAnonymous) {
        this.store.patch(current.subject, { email, passwordHash, name, isAnonymous: false, upgradedAt: now });
        return this.issueSession(this.store.get(current.subject)!.document);
      }
      const id = this.store.insert("_accounts", { email, passwordHash, name, isAnonymous: false, createdAt: now }, { now });
      return this.issueSession(this.store.get(id)!.document);
    });
  }

  async signIn(args: { email: string; password: string }): Promise<AccountSession> {
    const email = normalizeEmail(args.email);
    const account = await this.exclusive(async () => this.accountByEmail(email));
    const stored = account?.["passwordHash"];
    const legacy = this.definition.auth?.verifyLegacyPassword;
    if (!account || typeof stored !== "string" || !(await verifyPassword(args.password, stored, legacy))) throw new BackendError("Wrong email or password");
    const rehash = stored.startsWith("pbkdf2$") ? null : await hashPassword(args.password);
    return this.accountTransaction(async () => {
      if (rehash) this.store.patch(account._id, { passwordHash: rehash });
      return this.issueSession(this.store.get(account._id)!.document);
    });
  }

  /** A fresh token for the same session, extended; null when the token is no longer valid. */
  async refresh(token: string): Promise<AccountSession | null> {
    const identity = await this.identify(token);
    if (!identity || identity.issuer !== SESSION_ISSUER) return null;
    return this.accountTransaction(async () => {
      const claims = await verifyHs256(token, this.secret, this.now());
      if (claims && typeof claims["sid"] === "string") this.store.delete(claims["sid"]);
      return this.issueSession(this.store.get(identity.subject)!.document);
    });
  }

  async signOut(token: string): Promise<void> {
    const claims = await verifyHs256(token, this.secret, this.now());
    if (!claims || typeof claims["sid"] !== "string") return;
    const sessionId = claims["sid"];
    await this.accountTransaction(async () => {
      const row = this.store.get(sessionId);
      if (row?.table === "_sessions") this.store.delete(sessionId);
    });
  }

  /** Writes an imported account with its original id, so rows keyed by that id keep their owner. */
  importAccount(account: { id: string; email?: string; name?: string; passwordHash?: string; isAnonymous: boolean; createdAt: number }): Promise<void> {
    return this.accountTransaction(async () => {
      if (this.store.get(account.id)) return;
      const { id, ...fields } = account;
      this.store.insert("_accounts", { ...fields, ...(fields.email ? { email: normalizeEmail(fields.email) } : {}) }, { id, creationTime: account.createdAt, now: this.now() });
    });
  }

  /** Writes documents with their original ids and creation times. */
  importDocuments(table: string, documents: readonly Record<string, unknown>[]): Promise<number> {
    return this.exclusive(async () =>
      this.transact(() => {
        let written = 0;
        for (const document of documents) {
          const id = document["_id"];
          const creationTime = document["_creationTime"];
          if (typeof id !== "string" || typeof creationTime !== "number") throw new Error(`Imported ${table} document needs _id and _creationTime`);
          if (this.store.get(id)) continue;
          this.store.insert(table, document, { id, creationTime, now: this.now() });
          written += 1;
        }
        return written;
      }),
    );
  }

  hasFunction(name: string): boolean {
    return this.functions.has(name);
  }
}

function accountIdentity(account: StoredDocument): UserIdentity {
  return {
    subject: account._id,
    issuer: SESSION_ISSUER,
    tokenIdentifier: `${SESSION_ISSUER}|${account._id}`,
    isAnonymous: account["isAnonymous"] === true,
    ...(typeof account["email"] === "string" ? { email: account["email"] } : {}),
    ...(typeof account["name"] === "string" ? { name: account["name"] } : {}),
  };
}

function normalizeEmail(email: string): string {
  const trimmed = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) throw new BackendError("Enter a valid email address");
  return trimmed;
}

/** What a caller receives: JSON-safe, with `undefined` as `null`, as Convex returns it. */
export function toResult(value: unknown): unknown {
  return value === undefined ? null : cloneValue(value);
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function keyPrefix(state: string): Uint8Array {
  return encodeTuple([state]);
}

function keyPrefixEnd(state: string): Uint8Array {
  return prefixEnd(encodeTuple([state]))!;
}

function keyUpTo(state: string, time: number): Uint8Array {
  return prefixEnd(encodeTuple([state, time]))!;
}
