import { serverKit, type DataModelFromSchema } from "../server";
import type { schema } from "./notesBackend";

export const { query } = serverKit<DataModelFromSchema<typeof schema>>();
