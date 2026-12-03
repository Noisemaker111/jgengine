/** @jsxImportSource @jgengine/core/ui/jsx */
import { useMemo } from "@jgengine/core/ui/jsx";

import type { RuntimePlayControl } from "@jgengine/core/editor/index";
import { useRuneViewport } from "@jgengine/core/ui/rune/elements.view";
import { RuneLabel, RuneRoot, RuneView } from "@jgengine/core/ui/rune/primitives.view";

import type { EditorHostApi } from "../session";
import { useStoreSelector } from "../useStoreSelector";
import { EditorRuneButton, editorRuneTheme } from "./runeChrome";

const C = editorRuneTheme.colors;

/**
 * Subscribe to the host runtime play-control (pause / pending steps) as an external store.
 * Shared by the play-mode chrome pieces so none of them hand-rolls a `setState` mirror.
 * @internal
 */
export function usePlayControl(api: EditorHostApi): RuntimePlayControl {
  const store = useMemo(
    () => ({ getState: api.getPlayControl, subscribe: api.subscribePlayControl }),
    [api],
  );
  return useStoreSelector(store, (play) => play);
}

/**
 * Slim shell chrome for Play mode — same app-bar language as edit mode so switching modes
 * does not feel like an app swap. Pause / Resume / Step drive the existing runtime play
 * controls (`runtime_pause` / `runtime_resume` / `runtime_step`); Exit returns to edit.
 * @internal
 */
export function PlayModeBar({
  gameId,
  api,
  onExit,
  exitLabel = "Editor",
}: {
  gameId: string;
  api: EditorHostApi;
  onExit: () => void;
  exitLabel?: string;
}) {
  const play = usePlayControl(api);

  const { width } = useRuneViewport();
  const compact = width < 640;

  return (
    <RuneView pin={[0, 0, 0, null]} variant="appBar" layout="row" items="center" justify="between" drag
      gap={8} padding={[0, 9, 0, 9]} role="banner" label="Play mode">
      <RuneView layout="row" items="center" gap={8}>
        <RuneView width={28} height={28} radius={6} shrink={false} fill="#16483c"
          border={{ width: 1, color: "#34d3994d" }} items="center" justify="center">
          <RuneLabel value="JG" color="#a7f3d0" size={11} weight={700} />
        </RuneView>
        <RuneView maxWidth={compact ? 104 : 180}>
          <RuneLabel value={gameId} height={16} clip size={13} weight={650} />
          <RuneLabel value="Play mode" size={10} color={C.muted} />
        </RuneView>
        {compact ? null : (
          <RuneView layout="row" items="center" gap={5} radius={8} shrink={false} padding={[3, 7, 3, 7]}
            fill={play.paused ? "#422e1a" : "#153930"}>
            <RuneView width={6} height={6} radius={3} fill={play.paused ? C.amber : C.green} />
            <RuneLabel value={play.paused ? "Paused" : "Playing"} size={10}
              color={play.paused ? "#fde68a" : "#a7f3d0"} />
          </RuneView>
        )}
      </RuneView>
      <RuneView layout="row" items="center" gap={4} shrink={false}>
        <EditorRuneButton icon={play.paused ? "play" : "pause"}
          tooltip={play.paused ? "Resume simulation" : "Pause simulation"} active={play.paused}
          run={() => api.handle({ method: play.paused ? "runtime_resume" : "runtime_pause" })} />
        <EditorRuneButton icon="step" tooltip="Step one frame (pause required)" disabled={!play.paused}
          run={() => api.handle({ method: "runtime_step", frames: 1 })} />
        <RuneView width={1} height={16} fill={C.line} />
        <EditorRuneButton variant="button" icon="panel" label={exitLabel}
          tooltip="Return to the editor (F2+E)" padding={[0, 8, 0, 8]} run={onExit} />
      </RuneView>
    </RuneView>
  );
}

/** Play hosts mount outside the edit shell's Rune surface. @internal */
export function PlayModeChrome(props: Parameters<typeof PlayModeBar>[0]) {
  return <RuneRoot theme={editorRuneTheme} layer={60} tabNavigation><PlayModeBar {...props} /></RuneRoot>;
}
