/** @jsxImportSource @jgengine/core/ui/jsx */
import { useState } from "@jgengine/core/ui/jsx";

import type { EditorCollection, EditorSession } from "@jgengine/core/editor/index";
import { RuneAction, RuneField, RuneLabel, RuneView } from "@jgengine/core/ui/rune/primitives.view";

import { EditorRuneButton, editorRuneTheme } from "./shell/runeChrome";
import { RuneColorInput } from "./shell/RuneColorInput";
import { shallowArrayEqual, useStoreSelector } from "./useStoreSelector";

const { colors } = editorRuneTheme;

function newCollectionId(): string {
  return `col_${Date.now().toString(36)}_${Math.floor(Math.random() * 1296).toString(36)}`;
}

/**
 * Named selection sets / production groups: bookmark the current selection, restore it later,
 * add-to / remove-from membership, and toggle a collection's color/lock/visibility. Locking a
 * collection blocks move and delete on its members at the session level (see `isEditorObjectLocked`).
 * @internal — mounted by `EditorChrome` as a left-aside tab.
 */
export function CollectionsPanel({ session }: { session: EditorSession }) {
  const document = useStoreSelector(session, (state) => state.document);
  const selection = useStoreSelector(session, (state) => state.selection, shallowArrayEqual);
  const [name, setName] = useState("");
  const collections = document.collections;

  const createFromSelection = (value: string) => {
    const trimmed = value.trim();
    if (trimmed.length === 0 || selection.length === 0) return;
    session.dispatch({ type: "createCollection", id: newCollectionId(), name: trimmed, memberIds: selection });
    setName("");
  };

  return (
    <RuneView grow={1} minHeight={0} shrink clip padding={8} gap={8}>
      <RuneLabel value="COLLECTIONS" size={10} weight={600} tracking={1} color={colors.muted} />
      <RuneView layout="row" items="center" gap={4}>
        <RuneField label="New collection name" placeholder="Collection name…" value={name}
          onChange={setName} onSubmit={createFromSelection} grow={1} shrink minWidth={0}
          height={28} padding={[0, 6, 0, 6]} size={11} radius={5} variant="button" />
        <EditorRuneButton label="From selection" variant="button" height={28} size={11} padding={[0, 6, 0, 6]}
          disabled={selection.length === 0 || name.trim().length === 0} run={() => createFromSelection(name)} />
      </RuneView>
      {selection.length === 0 ? (
        <RuneLabel value="Select objects first, then name and save a set." size={10} color={colors.muted} />
      ) : null}
      <RuneView scroll grow={1} minHeight={0} shrink gap={4} padding={[0, 3, 0, 0]}>
        {collections.length === 0 ? (
          <RuneLabel value="No collections yet." size={11} color={colors.muted} />
        ) : (
          collections.map((collection) => (
            <CollectionRow key={collection.id} session={session} collection={collection} selection={selection} />
          ))
        )}
      </RuneView>
    </RuneView>
  );
}

function CollectionRow({
  session,
  collection,
  selection,
}: {
  session: EditorSession;
  collection: EditorCollection;
  selection: readonly string[];
}) {
  const color = collection.color ?? "#64748b";
  const locked = collection.locked === true;
  const visible = collection.visible !== false;
  return (
    <RuneView gap={4} radius={6} border={{ width: 1, color: colors.line }} fill={colors.bar} padding={6}>
      <RuneView layout="row" items="center" gap={5}>
        <RuneView width={10} height={10} radius={5} fill={color} border={{ width: 1, color: colors.line }} />
        <RuneAction variant="ghost" label={`Restore selection: ${collection.name}`} tooltip="Restore selection"
          grow={1} minWidth={0} shrink clip height={24} justify="center" padding={[0, 4, 0, 4]}
          run={() => session.dispatch({ type: "selectCollection", id: collection.id })}>
          <RuneLabel value={collection.name} size={12} color={colors.ink} height={16} clip />
        </RuneAction>
        <RuneLabel value={collection.memberIds.length} size={10} mono color={colors.muted} />
      </RuneView>
      <RuneView layout="row" items="center" gap={4}>
        <EditorRuneButton label={locked ? "Locked" : "Lock"} active={locked} color={locked ? colors.amber : colors.ink}
          height={24} size={10} padding={[0, 5, 0, 5]} run={() => session.dispatch({ type: "setCollectionFlags", id: collection.id, patch: { locked: !locked } })} />
        <EditorRuneButton label={visible ? "Visible" : "Hidden"} active={visible}
          height={24} size={10} padding={[0, 5, 0, 5]} run={() => session.dispatch({ type: "setCollectionFlags", id: collection.id, patch: { visible: !visible } })} />
        <RuneView grow={1} />
        <EditorRuneButton icon="trash" iconSize={12} tooltip={`Delete ${collection.name}`} color={colors.rose}
          height={24} run={() => session.dispatch({ type: "deleteCollection", id: collection.id })} />
      </RuneView>
      <RuneColorInput label={`Color for ${collection.name}`} value={color}
        onChange={next => session.dispatch({ type: "setCollectionFlags", id: collection.id, patch: { color: next } })} />
      <RuneView layout="row" items="center" gap={4}>
        <EditorRuneButton label="+ Add selected" variant="button" height={24} size={10} padding={[0, 5, 0, 5]}
          disabled={selection.length === 0} run={() => session.dispatch({ type: "addToCollection", id: collection.id, ids: selection })} />
        <EditorRuneButton label="− Remove selected" variant="button" height={24} size={10} padding={[0, 5, 0, 5]}
          disabled={selection.length === 0} run={() => session.dispatch({ type: "removeFromCollection", id: collection.id, ids: selection })} />
      </RuneView>
    </RuneView>
  );
}
