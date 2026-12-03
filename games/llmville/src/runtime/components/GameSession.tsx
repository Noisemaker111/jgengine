/** @jsxImportSource @jgengine/core/ui/jsx */
import { useBackend } from "@jgengine/cloudflare/react";
import { useEffect, useMemo } from "@jgengine/core/ui/jsx";

import { createCloudflareGameBackend } from "@jgengine/cloudflare/engine/createCloudflareGameBackend";
import type { ShellMultiplayer } from "@jgengine/core/multiplayer/multiplayer.draw";
import { GameHost } from "@jgengine/core/shell/GameHost.draw";
import { LLMVILLE_GAME_ID } from "@llmville/game/game/runtime/definition";
import { game } from "../../game.config";
import { RackHardwareDragVisualProvider } from "../../infrastructure/rackHardwareDragVisual";
import { LlmvilleSessionProvider, type LlmvilleSessionIdentity } from "../llmvilleSession";
import { TabletNavProvider } from "../../tablet/components/tabletNav";
import { useTabletNav } from "../../tablet/tablet";

/** The shell joins the shared world (`runtime:*`) and carries poses on its presence lane (`presence:*`). */
function useWorldMultiplayer(userId: string): ShellMultiplayer {
  const client = useBackend();
  return useMemo(
    () => ({
      gameId: LLMVILLE_GAME_ID,
      userId,
      backend: createCloudflareGameBackend({ client, gameId: LLMVILLE_GAME_ID, userId }),
      feedActions: [],
    }),
    [client, userId],
  );
}

export function GameSession({ user, gameId }: LlmvilleSessionIdentity) {
  const identity = useMemo(() => ({ user, gameId }), [user.id, user.name, gameId]);
  const { nav: tabletNav, containerRef } = useTabletNav({ gameId: identity.gameId });
  const multiplayer = useWorldMultiplayer(identity.user.id);

  useEffect(() => {
    // The shell mounts its canvas straight into the page root; pointer-lock focus finds it there.
    const root = document.getElementById("app");
    if (root instanceof HTMLDivElement) containerRef.current = root;
  }, [containerRef]);

  useEffect(() => {
    const previousTitle = document.title;
    document.title = game.game.name;
    return () => {
      document.title = previousTitle;
    };
  }, []);

  return (
    <LlmvilleSessionProvider identity={identity} tabletNav={tabletNav} containerRef={containerRef}>
      <RackHardwareDragVisualProvider>
        <TabletNavProvider value={tabletNav}>
          <GameHost playable={game} gameId={LLMVILLE_GAME_ID} multiplayer={multiplayer} />
        </TabletNavProvider>
      </RackHardwareDragVisualProvider>
    </LlmvilleSessionProvider>
  );
}
