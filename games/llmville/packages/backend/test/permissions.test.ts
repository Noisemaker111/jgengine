import { describe, expect, test } from "bun:test";

process.env["CONVEX_SITE_URL"] ??= "http://127.0.0.1:3211";

const { canEdit, canRead } = await import("../convex/permissions");
const { BOT_NONCE_CLAIM, botActorExternalId } = await import("../convex/botActor");

type Ctx = Parameters<typeof canRead>[0];
type Game = Parameters<typeof canRead>[1];

const game = { _id: "lab1", createdBy: "ann", bannedExternalIds: ["mal"] } as unknown as Game; // type-escape: a fake Convex document

function ctxFor(subject: string, nonce?: string, anonymous = false): Ctx {
  const bot = { _id: "b1", gameId: "lab1", ownerExternalId: "ann", tokenNonce: "n1", lastSeenAt: Date.now() };
  const fake = {
    auth: { getUserIdentity: async () => ({ subject, [BOT_NONCE_CLAIM]: nonce }) },
    runQuery: async () => ({ isAnonymous: anonymous }),
    db: {
      query: () => ({ withIndex: () => ({ unique: async () => bot }) }),
      insert: async () => "",
      patch: async () => undefined,
    },
  };
  return fake as unknown as Ctx; // type-escape: a fake Convex context
}

async function access(actor: string, nonce?: string, anonymous = false): Promise<[boolean, boolean]> {
  const ctx = ctxFor(actor, nonce, anonymous);
  return [await canRead(ctx, game, actor), await canEdit(ctx, game, actor)];
}

describe("lab access", () => {
  test("the owner and the owner's live bot build, visitors look, guests and the banned get nothing", async () => {
    expect(await access("ann")).toEqual([true, true]);
    expect(await access(botActorExternalId("ann"), "n1")).toEqual([true, true]);
    expect(await access(botActorExternalId("ann"), "stale")).toEqual([true, false]);
    expect(await access("bob")).toEqual([true, false]);
    expect(await access("mal")).toEqual([false, false]);
    expect(await access(botActorExternalId("mal"))).toEqual([false, false]);
    expect(await access("guest", undefined, true)).toEqual([false, false]);
    expect(await access("ann", undefined, true)).toEqual([true, true]);
  });
});
