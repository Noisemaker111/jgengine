/** @jsxImportSource @jgengine/core/ui/jsx */
/**
 * Scripting workspace: lists every document object with an authored behavior trigger, selects them
 * for framing/inspection, and reuses {@link TriggerInspector} for edits. Writes go only through
 * session `setMarker` / `setVolume` meta patches (same path as the inspector Components tab).
 */

import { memo, useMemo } from "@jgengine/core/ui/jsx";

import type { EditorSession } from "@jgengine/core/editor/index";

import { listDocumentTriggers, type DocumentTriggerEntry } from "./listDocumentTriggers";
import type { EditorHostApi } from "./session";
import { TriggerInspector } from "./TriggerInspector";
import { RuneLabel, RuneView } from "@jgengine/core/ui/rune/primitives.view";
import { EditorRuneButton, editorRuneTheme } from "./shell/runeChrome";
import { shallowArrayEqual, useStoreSelector } from "./useStoreSelector";

function bindingSummary(entry: DocumentTriggerEntry): string {
  if (entry.bindings.length === 0) return "—";
  return entry.bindings.map((binding) => `${binding.on} → ${binding.action}`).join(" · ");
}

/**
 * Left-dock scripting workspace: document-wide trigger list + selected-object editor.
 * @internal — mounted by `EditorChrome` when the scripting rail workspace is active.
 */
export const ScriptingPanel = memo(function ScriptingPanel({
  session,
  api,
}: {
  session: EditorSession;
  api: EditorHostApi;
}) {
  const document = useStoreSelector(session, (state) => state.document);
  const selection = useStoreSelector(session, (state) => state.selection, shallowArrayEqual);
  const selectedId = selection[0];

  const entries = useMemo(() => listDocumentTriggers(document), [document]);

  const selectedEntry = selectedId === undefined ? undefined : entries.find((entry) => entry.sourceId === selectedId);
  const selectedMarker =
    selectedEntry?.sourceKind === "marker" ? document.markers.find((marker) => marker.id === selectedId) : undefined;
  const selectedVolume =
    selectedEntry?.sourceKind === "volume" ? document.volumes.find((volume) => volume.id === selectedId) : undefined;

  const selectEntry = (entry: DocumentTriggerEntry) => {
    session.dispatch({ type: "select", ids: [entry.sourceId] });
    api.handle({ method: "camera_goto", id: entry.sourceId });
  };

  return (
    <RuneView grow={1} minHeight={0} clip>
      <RuneView scroll {...(selectedEntry === undefined ? { grow: 1 } : { height: { fraction: 0.42 }, shrink: false })}
        minHeight={0} gap={4} padding={8}>
        <RuneView layout="row" items="center" justify="between">
          <RuneLabel value="Authored triggers" size={10} weight={600} color={editorRuneTheme.colors.muted} />
          <RuneLabel value={entries.length} format={String} size={10} mono color={editorRuneTheme.colors.muted} />
        </RuneView>
        {entries.length === 0 ? (
          <RuneLabel value="No behavior triggers yet. Select a marker or volume in the hierarchy, then add a trigger in Components."
            size={11} color={editorRuneTheme.colors.muted} padding={8} />
        ) : entries.map(entry => (
          <EditorRuneButton key={`${entry.sourceKind}:${entry.sourceId}`} width={{ fraction: 1 }} height={42}
            icon={entry.sourceKind === "volume" ? "cube" : "target"} iconSize={12} variant="button" justify="start"
            active={entry.sourceId === selectedId} accessibleLabel={entry.label} run={() => selectEntry(entry)}>
            <RuneView grow={1} minWidth={0} padding={[0, 5, 0, 0]} gap={2}>
              <RuneView layout="row" items="center" gap={4}>
                <RuneLabel value={entry.label} size={12} grow={1} minWidth={0} height={15} clip />
                <RuneLabel value={entry.sourceKind} size={10} color={editorRuneTheme.colors.muted} />
              </RuneView>
              <RuneLabel value={`${entry.objectKind} · ${bindingSummary(entry)}`} height={13} clip size={10} color={editorRuneTheme.colors.muted} />
            </RuneView>
          </EditorRuneButton>
        ))}
      </RuneView>

      {selectedMarker !== undefined ? (
        <RuneView scroll grow={1} minHeight={0} gap={5} padding={8} fill={editorRuneTheme.colors.strip}>
          <RuneLabel value={`Edit · ${selectedMarker.label ?? selectedMarker.id}`} size={10} weight={600} color={editorRuneTheme.colors.muted} />
          <TriggerInspector
            target="marker"
            meta={selectedMarker.meta}
            onMeta={(patch, coalesce) =>
              session.dispatch(
                {
                  type: "setMarker",
                  id: selectedMarker.id,
                  patch: { meta: { ...selectedMarker.meta, ...patch } },
                },
                { coalesce: `${coalesce}:${selectedMarker.id}` },
              )
            }
          />
        </RuneView>
      ) : null}

      {selectedVolume !== undefined ? (
        <RuneView scroll grow={1} minHeight={0} gap={5} padding={8} fill={editorRuneTheme.colors.strip}>
          <RuneLabel value={`Edit · ${selectedVolume.label ?? selectedVolume.id}`} size={10} weight={600} color={editorRuneTheme.colors.muted} />
          <TriggerInspector
            target="volume"
            meta={selectedVolume.meta}
            onMeta={(patch, coalesce) =>
              session.dispatch(
                {
                  type: "setVolume",
                  id: selectedVolume.id,
                  patch: { meta: { ...selectedVolume.meta, ...patch } },
                },
                { coalesce: `${coalesce}:${selectedVolume.id}` },
              )
            }
          />
        </RuneView>
      ) : null}

      {selectedId !== undefined && selectedEntry === undefined ? (
        <RuneLabel value="Selection has no authored trigger. Pick a row above or add a trigger in Components."
          size={10} color={editorRuneTheme.colors.muted} padding={8} />
      ) : null}
    </RuneView>
  );
});
