/** @jsxImportSource @jgengine/core/ui/jsx */
import { useState } from "@jgengine/core/ui/jsx";

import type { EditorPrefab, EditorSession } from "@jgengine/core/editor/index";
import { RuneField, RuneLabel, RuneView } from "@jgengine/core/ui/rune/primitives.view";

import type { EditorHostApi } from "./session";
import { EditorRuneButton, editorRuneTheme } from "./shell/runeChrome";
import { shallowArrayEqual, useStoreSelector } from "./useStoreSelector";

const { colors } = editorRuneTheme;

function newPrefabId(): string {
  return `prefab_${Date.now().toString(36)}_${Math.floor(Math.random() * 1296).toString(36)}`;
}

/**
 * Reusable object stamps: "make prefab" extracts the current selection into a named, serializable
 * fragment centered on its own bounds; "insert" stamps a fresh, freshly-id'd instance at the
 * camera focus point, tagged so `detach_prefab_instance` can later break the link. Prefabs travel
 * with the document — export/import (or copy the `prefabs` array) to reuse across games.
 * @internal — mounted by `EditorChrome` as a left-aside tab.
 */
export function PrefabsPanel({ session, api }: { session: EditorSession; api: EditorHostApi }) {
  const document = useStoreSelector(session, (state) => state.document);
  const selection = useStoreSelector(session, (state) => state.selection, shallowArrayEqual);
  const [name, setName] = useState("");
  const prefabs = document.prefabs;

  const makeFromSelection = (value: string) => {
    const trimmed = value.trim();
    if (trimmed.length === 0 || selection.length === 0) return;
    session.dispatch({ type: "createPrefab", id: newPrefabId(), name: trimmed, ids: selection });
    setName("");
  };

  const insertAt = (prefab: EditorPrefab) => {
    const focus = api.getFocusTarget() ?? { x: 0, y: 0, z: 0 };
    session.dispatch({ type: "insertPrefab", prefabId: prefab.id, at: focus });
  };

  return (
    <RuneView grow={1} minHeight={0} shrink clip padding={8} gap={8}>
      <RuneLabel value="PREFABS" size={10} weight={600} tracking={1} color={colors.muted} />
      <RuneView layout="row" items="center" gap={4}>
        <RuneField label="New prefab name" placeholder="Prefab name…" value={name}
          onChange={setName} onSubmit={makeFromSelection} grow={1} shrink minWidth={0}
          height={28} padding={[0, 6, 0, 6]} size={11} radius={5} variant="button" />
        <EditorRuneButton label="Make prefab" variant="button" height={28} size={11} padding={[0, 6, 0, 6]}
          disabled={selection.length === 0 || name.trim().length === 0} run={() => makeFromSelection(name)} />
      </RuneView>
      {selection.length === 0 ? (
        <RuneLabel value="Select objects, name them, then make a prefab from the selection." size={10} color={colors.muted} />
      ) : null}
      <RuneView scroll grow={1} minHeight={0} shrink gap={6} padding={[0, 3, 0, 0]}>
        {prefabs.length === 0 ? (
          <RuneLabel value="No prefabs yet." size={11} color={colors.muted} />
        ) : (
          prefabs.map((prefab) => {
            const count =
              prefab.fragment.markers.length +
              prefab.fragment.volumes.length +
              prefab.fragment.paths.length +
              prefab.fragment.annotations.length;
            return (
              <RuneView key={prefab.id} layout="row" items="center" gap={4} radius={6}
                border={{ width: 1, color: colors.line }} fill={colors.bar} padding={6}>
                <RuneView grow={1} minWidth={0} shrink>
                  <RuneLabel value={prefab.name} size={12} color={colors.ink} height={16} clip />
                  <RuneLabel value={`${count} objects`} size={10} color={colors.muted} />
                </RuneView>
                <EditorRuneButton label="Insert" accessibleLabel={`Insert ${prefab.name}`} color={colors.cyan}
                  variant="button" height={24} size={10} padding={[0, 5, 0, 5]} run={() => insertAt(prefab)} />
                <EditorRuneButton label="Delete" accessibleLabel={`Delete ${prefab.name}`} color={colors.rose}
                  variant="button" height={24} size={10} padding={[0, 5, 0, 5]}
                  run={() => session.dispatch({ type: "deletePrefab", prefabId: prefab.id })} />
              </RuneView>
            );
          })
        )}
      </RuneView>
    </RuneView>
  );
}
