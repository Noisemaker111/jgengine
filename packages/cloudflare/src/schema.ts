import { v, type AnyValidator, type Id, type ObjectType, type PropertyValidators, type Validator } from "./values";

export type SystemFields<TableName extends string> = { _id: Id<TableName>; _creationTime: number };

export type IndexFields = readonly string[];

export type TableDefinition<Document, Indexes extends Record<string, IndexFields> = {}> = {
  readonly validator: AnyValidator;
  readonly indexes: { [K in keyof Indexes]: Indexes[K] };
  readonly document?: Document;
  index<Name extends string, const Fields extends readonly [string, ...string[]]>(
    name: Name,
    fields: Fields,
  ): TableDefinition<Document, Indexes & Record<Name, Fields>>;
};

export function defineTable<F extends PropertyValidators>(fields: F): TableDefinition<ObjectType<F>>;
export function defineTable<T>(validator: Validator<T>): TableDefinition<T>;
export function defineTable(fields: PropertyValidators | AnyValidator): TableDefinition<unknown> {
  const validator = typeof (fields as AnyValidator).check === "function" ? (fields as AnyValidator) : v.object(fields as PropertyValidators);
  return tableWith(validator, {});
}

function tableWith(validator: AnyValidator, indexes: Record<string, IndexFields>): TableDefinition<unknown> {
  return {
    validator,
    indexes,
    index(name, fields) {
      if (name === "by_id" || name === "by_creation_time") throw new Error(`Index name ${name} is reserved`);
      if (name in indexes) throw new Error(`Index ${name} is defined twice`);
      return tableWith(validator, { ...indexes, [name]: fields }) as never;
    },
  };
}

export type AnyTables = Record<string, TableDefinition<any, any>>;

export type SchemaDefinition<Tables extends AnyTables> = { readonly tables: Tables };

export function defineSchema<Tables extends AnyTables>(tables: Tables, _options?: { schemaValidation?: boolean }): SchemaDefinition<Tables> {
  for (const name of Object.keys(tables)) {
    if (name.startsWith("_")) throw new Error(`Table name ${name} is reserved: names starting with "_" belong to the engine`);
  }
  return { tables };
}

type DocumentOf<T> = T extends TableDefinition<infer D, any> ? D : never;
type IndexesOf<T> = T extends TableDefinition<any, infer I> ? I : never;

/** Everything the typed database needs to know about a schema. */
export type DataModelFromSchema<S extends SchemaDefinition<AnyTables>> = {
  [T in keyof S["tables"] & string]: {
    document: DocumentOf<S["tables"][T]> & SystemFields<T>;
    indexes: IndexesOf<S["tables"][T]> & { by_creation_time: readonly ["_creationTime"]; by_id: readonly ["_id"] };
  };
};

export type GenericDataModel = Record<string, { document: Record<string, any>; indexes: Record<string, IndexFields> }>;

export type TableNamesIn<DM extends GenericDataModel> = keyof DM & string;
export type DocumentIn<DM extends GenericDataModel, T extends TableNamesIn<DM>> = DM[T]["document"];
