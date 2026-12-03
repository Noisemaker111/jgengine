import { anyApi, defineBackend, defineSchema, defineTable, serverKit, v, BackendError, type DataModelFromSchema } from "../server";

const schema = defineSchema({ notes: defineTable({ owner: v.string(), text: v.string() }).index("by_owner", ["owner"]) });
type DM = DataModelFromSchema<typeof schema>;
const { query, mutation } = serverKit<DM>();
const api = anyApi;
/** A small backend for tests and the Workers smoke run: notes owned by the signed-in account. */
const notes = {
  mine: query({
    args: {},
    handler: async (ctx) => {
      const identity = await ctx.auth.getUserIdentity();
      if (!identity) return null;
      return (await ctx.db.query("notes").withIndex("by_owner", (q) => q.eq("owner", identity.subject)).collect()).map((note) => note.text);
    },
  }),
  all: query({ args: {}, handler: async (ctx) => (await ctx.db.query("notes").collect()).length }),
  add: mutation({
    args: { text: v.string() },
    handler: async (ctx, args) => {
      const identity = await ctx.auth.getUserIdentity();
      if (!identity) throw new BackendError({ code: "signed_out" });
      if (args.text === "") throw new BackendError("Write something first");
      await ctx.db.insert("notes", { owner: identity.subject, text: args.text });
    },
  }),
};

export default defineBackend({ schema, functions: { notes } });
