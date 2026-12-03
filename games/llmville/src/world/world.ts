import { navigate } from "../screens/screenRouter";
import { api } from "@llmville/backend/src/api";
import type { Id } from "@llmville/backend/src/dataModel";
import { useBackendAuth, useQuery } from "@jgengine/cloudflare/react";
import { useEffect } from "@jgengine/core/ui/jsx";

import { preloadSceneAssets } from "../scene/sceneAssetPreloadLazy";

/** The signed-in player's current world.
 *
 * `getUserWorld` resolves identity server-side from the session token, so this
 * fires the instant the backend accepts the stored session. The result stays honest:
 * `undefined` until loaded, then `null` only when the authenticated user
 * genuinely has no world. */
export function useUserWorld() {
  const { isAuthenticated: backendAuthenticated } = useBackendAuth();
  return useQuery(api.world.getUserWorld, backendAuthenticated ? {} : "skip");
}

export type GameRouteAccessPhase = "loading" | "redirecting" | "ready";

export const GAME_ROUTE_ACCESS_PHASE = {
  loading: "loading",
  redirecting: "redirecting",
  ready: "ready",
} as const satisfies Record<string, GameRouteAccessPhase>;

/** Redirect stale /game/:id URLs to the user's current world or home.
 *
 * Gated purely on backend auth, so an in-game refresh resolves access as soon as
 * the backend accepts the stored session. */
export function useGameRouteAccess(gameId: Id<"games">): GameRouteAccessPhase {
  const { isAuthenticated: backendAuthenticated, isLoading: backendAuthLoading } = useBackendAuth();
  const userWorld = useUserWorld();
  const gameState = useQuery(
    api.world.state,
    backendAuthenticated ? { gameId } : "skip",
  );
  const authReady = !backendAuthLoading && backendAuthenticated;

  useEffect(() => {
    if (!authReady) return;
    if (userWorld === undefined || gameState === undefined) return;
    if (gameState.access.canView) return;

    if (userWorld !== null && userWorld._id !== gameId) {
      void navigate({ to: "/game/$gameId", params: { gameId: userWorld._id }, replace: true });
      return;
    }
    void navigate({ to: "/", replace: true });
  }, [authReady, gameId, gameState, navigate, userWorld]);

  if (!authReady) return GAME_ROUTE_ACCESS_PHASE.loading;
  if (userWorld === undefined || gameState === undefined) return GAME_ROUTE_ACCESS_PHASE.loading;
  if (!gameState.access.canView) return GAME_ROUTE_ACCESS_PHASE.redirecting;
  return GAME_ROUTE_ACCESS_PHASE.ready;
}

/**
 * Start world scene queries and map assets as early as possible on the game route
 * so they overlap with auth, route-access checks, and JS chunk loading.
 */
export function useWarmGameWorldQueries(gameId: Id<"games">): void {
  const { isAuthenticated: backendAuthenticated } = useBackendAuth();
  const canQuery = backendAuthenticated;

  useQuery(
    api.world.state,
    canQuery ? { gameId } : "skip",
  );
  useQuery(
    api.world.scene,
    canQuery ? { gameId } : "skip",
  );

  useEffect(() => {
    preloadSceneAssets();
  }, []);
}
