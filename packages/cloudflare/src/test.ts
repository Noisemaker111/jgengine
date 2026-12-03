import { Database } from "bun:sqlite";

import type { DatabaseWriter } from "./database";
import { getFunctionName, type AnyFunctionReference, type FunctionArgs, type FunctionReturnType, type Scheduler, type UserIdentity } from "./functions";
import { BackendRuntime, SESSION_ISSUER, type BackendDefinition } from "./runtime";
import type { GenericDataModel } from "./schema";
import type { SqlDriver } from "./store";

/** bun:sqlite behind the store's driver shape: the same SQL the Durable Object runs, in memory. */
export function bunSqlDriver(database = new Database(":memory:")): SqlDriver {
  return { exec: (sql, ...params) => database.query(sql).all(...(params as never[])) as Record<string, unknown>[] };
}

type Caller = {
  query<R extends AnyFunctionReference>(reference: R, args?: FunctionArgs<R>): Promise<FunctionReturnType<R>>;
  mutation<R extends AnyFunctionReference>(reference: R, args?: FunctionArgs<R>): Promise<FunctionReturnType<R>>;
  action<R extends AnyFunctionReference>(reference: R, args?: FunctionArgs<R>): Promise<FunctionReturnType<R>>;
  fetch(path: string, init?: RequestInit): Promise<Response>;
};

export type TestBackend<DM extends GenericDataModel = GenericDataModel> = Caller & {
  runtime: BackendRuntime;
  withIdentity(identity: Partial<UserIdentity> & { subject?: string }): Caller;
  run<T>(work: (ctx: { db: DatabaseWriter<DM>; scheduler: Scheduler }) => Promise<T>): Promise<T>;
  /** Runs every scheduled job that is due by the current clock, including ones those jobs schedule, until none is due. */
  finishInProgressScheduledFunctions(): Promise<void>;
  finishAllScheduledFunctions(advanceTimers: () => void, maxIterations?: number): Promise<void>;
};

let anonymousCount = 0;

/** The backend in memory, for `bun test`: every function, the scheduler and the clock (`setSystemTime`) as deployed. */
export function createTestBackend<DM extends GenericDataModel = GenericDataModel>(definition: BackendDefinition): TestBackend<DM> {
  const runtime = new BackendRuntime(definition, { sql: bunSqlDriver(), secret: "test-secret-0123456789abcdef0123456789" });
  runtime.init();
  const caller = (identity: UserIdentity | null): Caller => ({
    query: async (reference, args) => (await runtime.query(getFunctionName(reference), args ?? {}, identity, { allowInternal: true })).value as never,
    mutation: (reference, args) => runtime.mutation(getFunctionName(reference), args ?? {}, identity, { allowInternal: true }) as never,
    action: (reference, args) => runtime.action(getFunctionName(reference), args ?? {}, identity, { allowInternal: true }) as never,
    fetch: async (path, init) => {
      const response = await runtime.http(new Request(new URL(path, "http://backend.test"), init), identity);
      return response ?? new Response("Not found", { status: 404 });
    },
  });
  return {
    runtime,
    ...caller(null),
    withIdentity(partial) {
      anonymousCount += 1;
      const subject = partial.subject ?? `test-user-${anonymousCount}`;
      const issuer = partial.issuer ?? SESSION_ISSUER;
      return caller({ ...partial, subject, issuer, tokenIdentifier: partial.tokenIdentifier ?? `${issuer}|${subject}` });
    },
    run: (work) => runtime.transaction(work as never) as never,
    async finishInProgressScheduledFunctions() {
      for (let round = 0; round < 1000; round += 1) {
        if ((await runtime.runDueJobs()) === 0) return;
      }
      throw new Error("Scheduled functions kept scheduling due work after 1000 rounds");
    },
    async finishAllScheduledFunctions(advanceTimers, maxIterations = 100) {
      for (let i = 0; i < maxIterations; i += 1) {
        advanceTimers();
        if ((await runtime.runDueJobs()) === 0 && runtime.nextWakeAt() === null) return;
      }
    },
  };
}
