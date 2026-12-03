import type { Id } from "@llmville/backend/src/dataModel";

/** Minimal shape the main menu needs from `getUserWorld`. */
export interface MenuWorld {
  _id: Id<"games">;
}

/**
 * The single source of truth for the main-menu primary action.
 *
 * Everything the menu renders derives from this one value, so there is no
 * juggling of separate "loading" / "has world" booleans in the component.
 */
export const MAIN_MENU_KIND = {
  loading: "loading",
  new: "new",
  continue: "continue",
} as const;

export type MainMenuPhase =
  | { kind: typeof MAIN_MENU_KIND.loading }
  | { kind: typeof MAIN_MENU_KIND.new }
  | { kind: typeof MAIN_MENU_KIND.continue; gameId: Id<"games"> };

export interface DeriveMainMenuPhaseInput {
  /** True only on a genuine cold first-auth (the backend is still checking the session). */
  authLoading: boolean;
  /** Backend-auth derived: a remembered login is authenticated once the backend accepts it. */
  isAuthenticated: boolean;
  /**
   * From `useUserWorld`, which is gated on the backend identity:
   * `undefined` = still loading (incl. waiting on backend auth),
   * `null` = signed in with no world, object = the world.
   */
  userWorld: MenuWorld | null | undefined;
}

export function deriveMainMenuPhase({
  authLoading,
  isAuthenticated,
  userWorld,
}: DeriveMainMenuPhaseInput): MainMenuPhase {
  if (authLoading) return { kind: MAIN_MENU_KIND.loading };

  // Guests start a new lab (the action routes them to sign-in first).
  if (!isAuthenticated) return { kind: MAIN_MENU_KIND.new };

  // `userWorld` stays `undefined` until the backend identity has propagated and
  // the query has resolved, so this single check covers both — no flicker.
  if (userWorld === undefined) return { kind: MAIN_MENU_KIND.loading };
  if (userWorld === null) return { kind: MAIN_MENU_KIND.new };

  return { kind: MAIN_MENU_KIND.continue, gameId: userWorld._id };
}
