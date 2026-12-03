import type { DatabaseReader, DatabaseWriter } from "./database";
import type { GenericDataModel } from "./schema";
import type { Id, ObjectType, PropertyValidators, Value } from "./values";

export type FunctionKind = "query" | "mutation" | "action" | "httpAction";
export type FunctionVisibility = "public" | "internal";

/** Who called: a signed-in account, a guest, or a token from an extra issuer such as a bot key. */
export type UserIdentity = {
  subject: string;
  issuer: string;
  tokenIdentifier: string;
  isAnonymous?: boolean;
  email?: string;
  name?: string;
  [claim: string]: unknown;
};

export type Auth = { getUserIdentity(): Promise<UserIdentity | null> };

declare const referenceTypes: unique symbol;
export const FUNCTION_NAME = Symbol.for("jgengine.functionName");

export type FunctionReference<Kind extends FunctionKind = FunctionKind, Visibility extends FunctionVisibility = FunctionVisibility, Args = any, Returns = any> = {
  readonly [FUNCTION_NAME]?: string;
  readonly [referenceTypes]?: { kind: Kind; visibility: Visibility; args: Args; returns: Returns };
};

export type AnyFunctionReference = FunctionReference<FunctionKind, FunctionVisibility, any, any>;
export type FunctionArgs<R> = R extends FunctionReference<any, any, infer A, any> ? A : never;
export type FunctionReturnType<R> = R extends FunctionReference<any, any, any, infer T> ? T : never;

/** `"module/path:export"`, the name a reference calls. */
export function getFunctionName(reference: AnyFunctionReference | string): string {
  if (typeof reference === "string") return reference;
  const name = reference[FUNCTION_NAME];
  if (typeof name !== "string") throw new Error("Not a function reference");
  return name;
}

/** A reference from its name, for code that cannot import the api object. */
export function makeFunctionReference<Kind extends FunctionKind, Args = any, Returns = any>(name: string): FunctionReference<Kind, "public", Args, Returns> {
  return { [FUNCTION_NAME]: name } as FunctionReference<Kind, "public", Args, Returns>;
}

/** One proxy per path, so `api.a.b` is the same object on every read and hooks can key on it. */
function referenceProxy(path: string[]): unknown {
  const children = new Map<string, unknown>();
  return new Proxy(
    {},
    {
      get(_target, key) {
        if (key === FUNCTION_NAME) {
          if (path.length < 2) throw new Error(`${path.join(".")} is a module, not a function`);
          return `${path.slice(0, -1).join("/")}:${path[path.length - 1]}`;
        }
        if (typeof key === "symbol") return undefined;
        let child = children.get(key);
        if (child === undefined) children.set(key, (child = referenceProxy([...path, key])));
        return child;
      },
    },
  );
}

/** References for every function, typed by `ApiFromModules`. */
export const anyApi: any = referenceProxy([]);

export type Scheduler = {
  runAfter<R extends FunctionReference<"mutation" | "action">>(delayMs: number, reference: R, args: FunctionArgs<R>): Promise<Id<"_scheduled_functions">>;
  runAt<R extends FunctionReference<"mutation" | "action">>(timestamp: number | Date, reference: R, args: FunctionArgs<R>): Promise<Id<"_scheduled_functions">>;
  cancel(id: Id<"_scheduled_functions">): Promise<void>;
};

export type QueryCtx<DM extends GenericDataModel = GenericDataModel> = { db: DatabaseReader<DM>; auth: Auth };
export type MutationCtx<DM extends GenericDataModel = GenericDataModel> = { db: DatabaseWriter<DM>; auth: Auth; scheduler: Scheduler };
export type ActionCtx = {
  auth: Auth;
  scheduler: Scheduler;
  runQuery<R extends FunctionReference<"query">>(reference: R, args: FunctionArgs<R>): Promise<FunctionReturnType<R>>;
  runMutation<R extends FunctionReference<"mutation">>(reference: R, args: FunctionArgs<R>): Promise<FunctionReturnType<R>>;
  runAction<R extends FunctionReference<"action">>(reference: R, args: FunctionArgs<R>): Promise<FunctionReturnType<R>>;
};

export type RegisteredFunction<Kind extends FunctionKind, Visibility extends FunctionVisibility, Args, Returns> = {
  readonly kind: Kind;
  readonly visibility: Visibility;
  readonly args: PropertyValidators | undefined;
  readonly handler: (ctx: any, args: any) => unknown;
  readonly isQuery: Kind extends "query" ? true : false;
  readonly isMutation: Kind extends "mutation" ? true : false;
  readonly isAction: Kind extends "action" ? true : false;
  readonly isHttpAction: Kind extends "httpAction" ? true : false;
  readonly isPublic: Visibility extends "public" ? true : false;
  readonly isInternal: Visibility extends "internal" ? true : false;
  readonly __types?: { args: Args; returns: Returns };
};

export type AnyRegisteredFunction = RegisteredFunction<FunctionKind, FunctionVisibility, any, any>;

type Definition<Ctx, ArgsValidators extends PropertyValidators | undefined, HandlerArgs, Returns> =
  | { args?: ArgsValidators; returns?: unknown; handler: (ctx: Ctx, args: HandlerArgs) => Returns }
  | ((ctx: Ctx, args: HandlerArgs) => Returns);

type Builder<Kind extends FunctionKind, Visibility extends FunctionVisibility, Ctx> = {
  <V extends PropertyValidators, Returns>(definition: { args: V; returns?: unknown; handler: (ctx: Ctx, args: ObjectType<V>) => Returns }): RegisteredFunction<Kind, Visibility, ObjectType<V>, Awaited<Returns>>;
  <Args extends Record<string, unknown> = Record<string, never>, Returns = unknown>(
    definition: { returns?: unknown; handler: (ctx: Ctx, args: Args) => Returns } | ((ctx: Ctx, args: Args) => Returns),
  ): RegisteredFunction<Kind, Visibility, Args, Awaited<Returns>>;
};

function builder<Kind extends FunctionKind, Visibility extends FunctionVisibility>(kind: Kind, visibility: Visibility): Builder<Kind, Visibility, any> {
  return ((definition: Definition<unknown, PropertyValidators | undefined, unknown, unknown>) => {
    const handler = typeof definition === "function" ? definition : definition.handler;
    const args = typeof definition === "function" ? undefined : definition.args;
    return {
      kind,
      visibility,
      args,
      handler,
      isQuery: kind === "query",
      isMutation: kind === "mutation",
      isAction: kind === "action",
      isHttpAction: kind === "httpAction",
      isPublic: visibility === "public",
      isInternal: visibility === "internal",
    };
  }) as Builder<Kind, Visibility, any>;
}

/** The function builders, typed by a backend's data model. A backend exports these from one file and every module imports them. */
export function serverKit<DM extends GenericDataModel>() {
  return {
    query: builder("query", "public") as Builder<"query", "public", QueryCtx<DM>>,
    internalQuery: builder("query", "internal") as Builder<"query", "internal", QueryCtx<DM>>,
    mutation: builder("mutation", "public") as Builder<"mutation", "public", MutationCtx<DM>>,
    internalMutation: builder("mutation", "internal") as Builder<"mutation", "internal", MutationCtx<DM>>,
    action: builder("action", "public") as Builder<"action", "public", ActionCtx>,
    internalAction: builder("action", "internal") as Builder<"action", "internal", ActionCtx>,
  };
}

export type HttpActionHandler = (ctx: ActionCtx, request: Request) => Promise<Response>;
export type RegisteredHttpAction = { readonly isHttpAction: true; readonly handler: HttpActionHandler };

export function httpAction(handler: HttpActionHandler): RegisteredHttpAction {
  return { isHttpAction: true, handler };
}

type ReferenceFor<F, Visibility extends FunctionVisibility> = F extends RegisteredFunction<infer Kind, Visibility, infer Args, infer Returns>
  ? FunctionReference<Kind, Visibility, Args, Returns>
  : never;

type ModuleApi<M, Visibility extends FunctionVisibility> = {
  [K in keyof M as ReferenceFor<M[K], Visibility> extends never ? (M[K] extends AnyRegisteredFunction ? never : M[K] extends Record<string, unknown> ? (ModuleApi<M[K], Visibility> extends Record<string, never> ? never : K) : never) : K]:
    M[K] extends AnyRegisteredFunction ? ReferenceFor<M[K], Visibility> : ModuleApi<M[K], Visibility>;
};

/** `api` from the backend's function modules: `{ world: typeof world, multiplayer: { worldChat: typeof worldChat } }`. */
export type ApiFromModules<Modules> = ModuleApi<Modules, "public">;
export type InternalApiFromModules<Modules> = ModuleApi<Modules, "internal">;

function isRegistered(value: unknown): value is AnyRegisteredFunction {
  return typeof value === "object" && value !== null && "handler" in value && "kind" in value && "visibility" in value;
}

function isModuleLike(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  if (Object.prototype.toString.call(value) === "[object Module]") return true;
  const proto = Object.getPrototypeOf(value);
  return proto === null || proto === Object.prototype;
}

/** Every registered function under its name, from the same nested module map the api types come from. */
export function collectFunctions(modules: Record<string, unknown>): Map<string, AnyRegisteredFunction> {
  const found = new Map<string, AnyRegisteredFunction>();
  const visit = (path: string[], value: Record<string, unknown>, depth: number) => {
    for (const [key, entry] of Object.entries(value)) {
      if (isRegistered(entry)) {
        if (path.length === 0) throw new Error(`Function ${key} must live in a module`);
        found.set(`${path.join("/")}:${key}`, entry);
      } else if (depth < 4 && isModuleLike(entry) && path.length < 4) {
        visit([...path, key], entry, depth + 1);
      }
    }
  };
  visit([], modules, 0);
  return found;
}

export type CronJob = { name: string; intervalMs: number; reference: FunctionReference<"mutation" | "action">; args: Record<string, Value> };

export function cronJobs() {
  const jobs: CronJob[] = [];
  return {
    jobs,
    interval<R extends FunctionReference<"mutation" | "action">>(
      name: string,
      schedule: { seconds?: number; minutes?: number; hours?: number },
      reference: R,
      ...args: [args?: FunctionArgs<R>]
    ): void {
      const intervalMs = ((schedule.hours ?? 0) * 3600 + (schedule.minutes ?? 0) * 60 + (schedule.seconds ?? 0)) * 1000;
      if (!(intervalMs > 0)) throw new Error(`Cron ${name} needs a positive interval`);
      if (jobs.some((job) => job.name === name)) throw new Error(`Cron ${name} is defined twice`);
      jobs.push({ name, intervalMs, reference, args: (args[0] ?? {}) as Record<string, Value> });
    },
  };
}

export type Crons = ReturnType<typeof cronJobs>;

export type HttpRoute = { path?: string; pathPrefix?: string; method: string; handler: RegisteredHttpAction };

export function httpRouter() {
  const routes: HttpRoute[] = [];
  return {
    routes,
    route(route: HttpRoute): void {
      if ((route.path === undefined) === (route.pathPrefix === undefined)) throw new Error("A route needs exactly one of path or pathPrefix");
      routes.push({ ...route, method: route.method.toUpperCase() });
    },
    lookup(path: string, method: string): HttpRoute | null {
      const upper = method.toUpperCase();
      return (
        routes.find((route) => route.method === upper && route.path === path) ??
        routes
          .filter((route) => route.method === upper && route.pathPrefix !== undefined && path.startsWith(route.pathPrefix))
          .sort((a, b) => b.pathPrefix!.length - a.pathPrefix!.length)[0] ??
        null
      );
    },
  };
}

export type HttpRouter = ReturnType<typeof httpRouter>;
