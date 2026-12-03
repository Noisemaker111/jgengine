import {
  serverKit,
  type ActionCtx as GenericActionCtx,
  type DatabaseReader as GenericDatabaseReader,
  type DatabaseWriter as GenericDatabaseWriter,
  type MutationCtx as GenericMutationCtx,
  type QueryCtx as GenericQueryCtx,
} from "@jgengine/cloudflare/server";
import type { DataModel } from "./dataModel";

export { httpAction } from "@jgengine/cloudflare/server";

export const { query, internalQuery, mutation, internalMutation, action, internalAction } = serverKit<DataModel>();

export type QueryCtx = GenericQueryCtx<DataModel>;
export type MutationCtx = GenericMutationCtx<DataModel>;
export type ActionCtx = GenericActionCtx;
export type DatabaseReader = GenericDatabaseReader<DataModel>;
export type DatabaseWriter = GenericDatabaseWriter<DataModel>;
