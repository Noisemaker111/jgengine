import { createTestBackend } from "@jgengine/cloudflare/test";

import type { DataModel } from "../src/dataModel";
import backend from "../src/index";

const { crons: _crons, ...withoutCrons } = backend;

/** Every backend function on an in-memory database, without the crons: tests drive the tick and clock themselves. */
export function createLlmvilleTest() {
  return createTestBackend<DataModel>(withoutCrons);
}
