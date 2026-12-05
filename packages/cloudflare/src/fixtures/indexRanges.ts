import { defineBackend, defineSchema, defineTable, serverKit, v, type DataModelFromSchema } from "../server";

const schema = defineSchema({
  slots: defineTable({ host: v.string(), rack: v.string(), slot: v.number(), live: v.boolean(), paidAt: v.optional(v.number()) })
    .index("by_host_rack_slot_live", ["host", "rack", "slot", "live"])
    .index("by_host_paid", ["host", "paidAt"]),
});
type DM = DataModelFromSchema<typeof schema>;
const { query, mutation } = serverKit<DM>();

/** Index ranges whose types must check: every field of a four-field index, and `_creationTime` after the last one. */
const slots = {
  add: mutation({
    args: { host: v.string(), rack: v.string(), slot: v.number(), live: v.boolean(), paidAt: v.optional(v.number()) },
    handler: (ctx, args) => ctx.db.insert("slots", args),
  }),
  liveSlot: query({
    args: { host: v.string(), rack: v.string(), slot: v.number() },
    handler: (ctx, args) =>
      ctx.db.query("slots").withIndex("by_host_rack_slot_live", (q) => q.eq("host", args.host).eq("rack", args.rack).eq("slot", args.slot).eq("live", true)).collect(),
  }),
  liveAbove: query({
    args: { host: v.string(), rack: v.string(), slot: v.number() },
    handler: (ctx, args) =>
      ctx.db.query("slots").withIndex("by_host_rack_slot_live", (q) => q.eq("host", args.host).eq("rack", args.rack).eq("slot", args.slot).gt("live", false)).collect(),
  }),
  unpaidAfter: query({
    args: { host: v.string(), after: v.number() },
    handler: (ctx, args) =>
      ctx.db.query("slots").withIndex("by_host_paid", (q) => q.eq("host", args.host).eq("paidAt", undefined).gt("_creationTime", args.after)).collect(),
  }),
};

export default defineBackend({ schema, functions: { slots } });
