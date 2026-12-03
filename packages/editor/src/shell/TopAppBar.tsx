/** @jsxImportSource @jgengine/core/ui/jsx */
import { useEffect, useRef, useState } from "@jgengine/core/ui/jsx";
import type { RuneElement } from "@jgengine/core/ui/rune/element";
import { useRuneViewport } from "@jgengine/core/ui/rune/elements.view";
import { RuneLabel, RuneView } from "@jgengine/core/ui/rune/primitives.view";

import { formatSavedRelative } from "./formatSavedRelative";
import type { IconName } from "./icons";
import { EditorRuneButton, editorRuneTheme } from "./runeChrome";

const C = editorRuneTheme.colors;

/** @internal Re-export for historical TopAppBar importers. */
export { formatSavedRelative } from "./formatSavedRelative";

/** Document save lifecycle mirrored from `useDocumentSave`. */
export type TopBarSaveState = "idle" | "saving" | "saved" | "error";

function SaveStatus({
  dirty,
  saveState,
  lastSavedAt,
}: {
  dirty: boolean;
  saveState: TopBarSaveState;
  /** Epoch ms of the last successful save this session; null when never saved this session. */
  lastSavedAt: number | null;
}) {
  // Tick once a minute so "Saved 2m ago" advances without a save/dirty transition.
  const [, setTick] = useState(0);
  useEffect(() => {
    if (dirty || lastSavedAt === null) return;
    const id = window.setInterval(() => setTick((value) => value + 1), 30_000);
    return () => window.clearInterval(id);
  }, [dirty, lastSavedAt]);

  const relative = lastSavedAt === null ? null : formatSavedRelative(lastSavedAt);
  const savedLabel = relative === null ? "Saved" : relative === "just now" ? "Saved just now" : `Saved ${relative}`;
  const [label, color, tooltip] = saveState === "saving" ? ["Saving…", C.cyan, "Saving…"]
    : saveState === "error" ? ["Save failed", C.rose, "Save failed"]
    : dirty ? ["Unsaved changes", C.amber, "Unsaved edits"]
    : [savedLabel, C.green, lastSavedAt === null ? "All edits saved" : `Last saved ${new Date(lastSavedAt).toLocaleString()}`];
  return (
    <RuneView layout="row" items="center" gap={5} shrink={false} tooltip={tooltip}>
      <RuneView width={6} height={6} radius={3} fill={color} />
      <RuneLabel value={label} size={11} color={C.muted} />
    </RuneView>
  );
}

/**
 * Global application bar: identity + save state on the left, command palette in the center,
 * history / run controls / document actions on the right. Pause and Step stay disabled in
 * edit mode; Play mode mounts {@link PlayModeBar}, which wires the same controls to the
 * runtime pause/step RPCs so mode switches keep shell chrome.
 */
export function TopAppBar({
  gameId,
  onExitToGame,
  exitLabel = "Exit to game",
  dirty,
  saveState,
  lastSavedAt = null,
  saveAvailable,
  saveError,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  onSave,
  onPlay,
  onWalk,
  onHud,
  onImport,
  onExport,
  onCopyJson,
  onOpenPalette,
  onToggleHelp,
  onResetLayout,
}: {
  gameId: string;
  /** When set (editor summoned over a game), renders an "Exit to game" control that closes the editor. */
  onExitToGame?: (() => void) | undefined;
  exitLabel?: string | undefined;
  dirty: boolean;
  saveState: TopBarSaveState;
  /** Epoch ms of the last successful save this session; omit/null when never saved. */
  lastSavedAt?: number | null;
  saveAvailable: boolean;
  saveError: string | null;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onSave: () => void;
  onPlay: () => void;
  onWalk: () => void;
  onHud: () => void;
  onImport: () => void;
  onExport: () => void;
  onCopyJson: () => void;
  onOpenPalette: () => void;
  onToggleHelp: () => void;
  onResetLayout: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuTrigger = useRef<RuneElement>(null);
  const { width } = useRuneViewport();
  const compact = width < 760;
  const iconWidth = compact ? 23 : 30;
  const button = { width: iconWidth, minWidth: iconWidth, iconSize: compact ? 13 : 15 };
  const action = compact ? button : { padding: [0, 10, 0, 10] as const };
  const menuItems = [
    { label: "Import scene JSON…", icon: "import", run: onImport },
    { label: "Export scene JSON", icon: "export", run: onExport },
    { label: "Copy JSON to clipboard", icon: "copy", run: onCopyJson },
    { label: "Reset panel layout", icon: "panel", run: onResetLayout },
    { label: "Keyboard shortcuts", icon: "help", run: onToggleHelp },
  ] satisfies readonly { label: string; icon: IconName; run: () => void }[];
  const closeMenu = () => {
    setMenuOpen(false);
    menuTrigger.current?.focus();
  };

  return (
    <>
      <RuneView pin={[0, 0, 0, null]} variant="appBar" layout="row" items="center" drag
        gap={compact ? 4 : 8} padding={compact ? [0, 5, 0, 5] : [0, 9, 0, 9]}
      >
        {onExitToGame === undefined ? null : (
          <EditorRuneButton {...action} variant="button" icon="close" {...(compact ? {} : { label: exitLabel })}
            tooltip={`${exitLabel} (F2+Q)`} run={onExitToGame} />
        )}
        <RuneView layout="row" items="center" gap={compact ? 4 : 8} shrink={false}>
          <RuneView width={compact ? 20 : 28} height={compact ? 22 : 28} radius={6}
            fill="#173745" border={{ width: 1, color: "#22d3ee4d" }} items="center" justify="center">
            <RuneLabel value="JG" color={C.cyan} size={compact ? 9 : 11} weight={700} />
          </RuneView>
          <RuneView maxWidth={compact ? 39 : width < 1000 ? 88 : 180}>
            <RuneLabel value={gameId} height={15} clip size={compact ? 10 : 13} weight={650} />
            {compact ? null : <RuneLabel value="Scene Editor" size={10} color={C.muted} />}
          </RuneView>
        </RuneView>
        {width >= 1000 ? <SaveStatus dirty={dirty} saveState={saveState} lastSavedAt={lastSavedAt} /> : null}
        <RuneView grow={1} shrink minWidth={iconWidth} items="center" justify="center">
          <EditorRuneButton {...(compact ? button : { width: { fraction: 1 }, maxWidth: 420, padding: [0, 8, 0, 8] })}
            icon="search" variant="button" color={C.subtle} tooltip="Open command palette (Ctrl+K)"
            accessibleLabel="Open command palette" run={onOpenPalette}>
            {compact ? null : (
              <>
                <RuneLabel value="Search or run a command…" grow={1} height={14} clip />
                {width >= 900 ? <RuneLabel value="Ctrl+K" size={10} mono shrink={false} /> : null}
              </>
            )}
          </EditorRuneButton>
        </RuneView>
        <RuneView layout="row" items="center" gap={compact ? 2 : 4} shrink={false}>
          <EditorRuneButton {...button} icon="undo" tooltip="Undo (Ctrl+Z)" run={onUndo} disabled={!canUndo} />
          <EditorRuneButton {...button} icon="redo" tooltip="Redo (Ctrl+Y)" run={onRedo} disabled={!canRedo} />
          {compact ? null : <RuneView width={1} height={16} fill={C.line} />}
          <EditorRuneButton {...action} icon="play" {...(compact ? {} : { label: "Play" })}
            tooltip="Enter Play mode (F2+E toggles back)" run={onPlay} fill="#047857" hover="#059669" />
          <EditorRuneButton {...button} icon="pause" tooltip="Pause — available in Play mode" disabled />
          <EditorRuneButton {...button} icon="step" tooltip="Step one frame — available in Play mode" disabled />
          {compact ? null : <RuneView width={1} height={16} fill={C.line} />}
          <EditorRuneButton {...button} icon="walk" tooltip="Walk the world" run={onWalk} />
          <EditorRuneButton {...button} icon="panel" tooltip="Lay out HUD panels" run={onHud} />
          {compact ? null : <RuneView width={1} height={16} fill={C.line} />}
          {saveAvailable ? (
            <EditorRuneButton {...action} variant="button" icon="save"
              {...(compact ? {} : { label: saveState === "saving" ? "Saving…" : saveState === "error" ? "Retry save" : "Save" })}
              tooltip={saveError ?? "Write the scene to the game's editor.scene.json (Ctrl+S)"}
              run={onSave} disabled={saveState === "saving"}
              {...(saveState === "error" ? { fill: "#be123c", hover: "#e11d48" }
                : dirty ? { fill: "#0e7490", hover: "#0891b2" } : {})} />
          ) : (
            <EditorRuneButton {...action} icon="export" active {...(compact ? {} : { label: "Export" })}
              tooltip="Download the scene document JSON" run={onExport} />
          )}
          <EditorRuneButton {...button} ref={menuTrigger} icon="settings" tooltip="Editor menu" active={menuOpen}
            run={() => setMenuOpen(true)} />
          <EditorRuneButton {...button} icon="help" tooltip="Keyboard shortcuts (?)" run={onToggleHelp} />
        </RuneView>
      </RuneView>
      {menuOpen ? (
        <RuneView pin={[0, 0, 0, 0]} modal onBack={closeMenu}>
          <RuneView pin={[0, 0, 0, 0]} onDrag={({ phase, cancelled }) => {
            if (phase === "up" && !cancelled) closeMenu();
          }} />
          <RuneView pin={[null, 43, compact ? 30 : 47, null]} role="dialog" label="Editor menu" drag
            width={224} gap={2} padding={6} radius={8} fill="#14171d"
            border={{ width: 1, color: C.line }} shadow={{ y: 8, blur: 18, color: "#00000099" }}>
            {menuItems.map(({ label, icon, run }, index) => (
              <RuneView key={label} gap={3}>
                {index === 3 ? <RuneView height={1} fill={C.line} /> : null}
                <EditorRuneButton label={label} icon={icon} justify="start" height={29} padding={[0, 7, 0, 7]}
                  run={() => { closeMenu(); run(); }} />
              </RuneView>
            ))}
          </RuneView>
        </RuneView>
      ) : null}
    </>
  );
}
