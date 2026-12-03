import { query } from "./notesKit";

/** A function module imported as a namespace, the way a backend's index lists its modules. */
export const count = query({ args: {}, handler: async (ctx) => (await ctx.db.query("notes").collect()).length });
