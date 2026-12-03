import type { DataModelFromSchema, Id as GenericId } from "@jgengine/cloudflare/server";
import type schema from "./schema";

export type DataModel = DataModelFromSchema<typeof schema>;
export type TableNames = keyof DataModel & string;
export type Doc<TableName extends TableNames> = DataModel[TableName]["document"];
export type Id<TableName extends TableNames | "_scheduled_functions"> = GenericId<TableName>;
