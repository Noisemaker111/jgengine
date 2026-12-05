export { defineSchema, defineTable } from "./schema";
export type { DataModelFromSchema, GenericDataModel, SchemaDefinition, SystemFields, TableDefinition } from "./schema";
export { v, BackendError } from "./values";
export type { Id, Infer, ObjectType, Value, Validator } from "./values";
export {
  anyApi,
  cronJobs,
  getFunctionName,
  httpAction,
  httpRouter,
  makeFunctionReference,
  serverKit,
} from "./functions";
export type {
  ActionCtx,
  ApiFromModules,
  Auth,
  FunctionArgs,
  FunctionReference,
  FunctionReturnType,
  InternalApiFromModules,
  MutationCtx,
  QueryCtx,
  RegisteredFunction,
  Scheduler,
  UserIdentity,
} from "./functions";
export type { DatabaseReader, DatabaseWriter, PaginationOptions, PaginationResult, Query } from "./database";
export { defineBackend } from "./runtime";
export type { BackendDefinition } from "./runtime";

import { v } from "./values";

export const paginationOptsValidator = v.object({
  numItems: v.number(),
  cursor: v.union(v.string(), v.null()),
  endCursor: v.optional(v.union(v.string(), v.null())),
  id: v.optional(v.number()),
  maximumRowsRead: v.optional(v.number()),
  maximumBytesRead: v.optional(v.number()),
});
