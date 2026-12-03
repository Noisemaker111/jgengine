/** @jsxImportSource @jgengine/core/ui/jsx */
import { memo, useEffect, useMemo, useRef, useState } from "@jgengine/core/ui/jsx";
import {
  collectDescendants,
  isEditorObjectCollectionLocked,
  isEditorObjectHidden,
  isEditorObjectLocked,
  isEditorObjectSelfLocked,
  wouldCreateCycle,
  type EditorSession,
} from "@jgengine/core/editor/index";
import type { RuneElement, RuneFocusedKey, RuneGesture } from "@jgengine/core/ui/rune/element";
import { RuneField, RuneLabel, RuneView } from "@jgengine/core/ui/rune/primitives.view";

import { MATERIAL_DRAG_MIME } from "../AssetBrowser";
import { flattenOutliner } from "../outlinerModel";
import type { EditorHostApi } from "../session";
import { shallowArrayEqual, useStoreSelector } from "../useStoreSelector";
import { selectableIds } from "./hierarchyA11y";
import { hierarchyWindow } from "./hierarchyWindow";
import { kindIcon } from "./icons";
import { renameEditorObject } from "./renameObject";
import { EditorRuneButton, editorRuneTheme } from "./runeChrome";

export { hierarchyActiveDescendantId, hierarchyRowDomId, selectableIds } from "./hierarchyA11y";

const ROW_HEIGHT = 26;
const ROOT_DROP = Symbol("root drop");
const { colors } = editorRuneTheme;
const CONTROL = { height: 24, width: 22, minWidth: 22, tabStop: false } as const;

/** The selector-subscribed Rune outliner: grouped and nested rows, native navigation, and scene actions. */
export const HierarchyPanel = memo(function HierarchyPanel({
  session, api, onAdd, onRowContextMenu, width, height,
}: {
  session: EditorSession;
  api: EditorHostApi;
  onAdd: () => void;
  onRowContextMenu?: (event: { clientX: number; clientY: number }, id: string) => void;
  width?: number;
  height?: number;
}) {
  const document = useStoreSelector(session, state => state.document);
  const selection = useStoreSelector(session, state => state.selection, shallowArrayEqual);
  const selectedId = selection[0];
  const visibilityStore = useMemo(() => ({ getState: api.getVisibility, subscribe: api.subscribeVisibility }), [api]);
  const visibility = useStoreSelector(visibilityStore, value => value);
  const [view, setView] = useState<"kind" | "tree">("kind");
  const [query, setQuery] = useState("");
  const [collapsedKinds, setCollapsedKinds] = useState<Record<string, boolean>>({});
  const [collapsedNodes, setCollapsedNodes] = useState<Record<string, boolean>>({});
  const [collapsedSearch, setCollapsedSearch] = useState<Record<string, boolean>>({});
  const searchingTree = view === "tree" && query.trim().length > 0;
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const flattened = flattenOutliner(document, { view, query, collapsedKinds, collapsedNodes: searchingTree ? {} : collapsedNodes });
    if (!searchingTree) return flattened;
    const lineage: string[] = [];
    const matches = new Set<string>();
    for (const row of flattened) {
      if (row.type !== "treeItem") continue;
      lineage.length = row.depth;
      lineage.push(row.id);
      if ([row.label, row.id, row.kind].some(value => value.toLowerCase().includes(q))) {
        for (const id of lineage) matches.add(id);
      }
    }
    let foldedDepth = Infinity;
    return flattened.flatMap(row => {
      if (row.type !== "treeItem" || !matches.has(row.id) || row.depth > foldedDepth) return [];
      foldedDepth = collapsedSearch[row.id] === true ? row.depth : Infinity;
      return row;
    });
  }, [document, view, query, collapsedKinds, collapsedNodes, collapsedSearch, searchingTree]);
  const total = document.markers.length + document.volumes.length + document.paths.length + document.annotations.length;
  const navigableIds = useMemo(() => selectableIds(rows), [rows]);
  const rowIndex = useMemo(() => {
    const index = new Map<string, number>();
    rows.forEach((row, position) => {
      if (row.type !== "group") index.set(row.type === "treeItem" ? row.id : row.ids[0]!, position);
    });
    return index;
  }, [rows]);
  const [activeId, setActive] = useState<string | null>(null);
  const immediateActive = useRef<string | null>(null);
  const setActiveId = (id: string) => {
    immediateActive.current = id;
    setActive(id);
  };
  const active = activeId === null || !navigableIds.includes(activeId)
    ? (selectedId !== undefined && navigableIds.includes(selectedId) ? selectedId : navigableIds[0])
    : activeId;
  const list = useRef<RuneElement>(null);
  const scroll = useRef({ offsetY: 0, viewportHeight: height ?? 320 });
  const [windowTop, setWindowTop] = useState(0);
  const [windowHeight, setWindowHeight] = useState(height ?? 320);
  const rowNodes = useRef(new Map<string, RuneElement>());
  const [rename, setRename] = useState<{ id: string; value: string } | null>(null);
  const renameCurrent = useRef(rename);

  const revealRow = (id: string) => {
    const index = rowIndex.get(id);
    if (index === undefined) return;
    const { offsetY, viewportHeight } = scroll.current;
    const y = index * ROW_HEIGHT;
    if (y < offsetY) list.current?.scrollTo(0, y);
    else if (y + ROW_HEIGHT > offsetY + viewportHeight) list.current?.scrollTo(0, y + ROW_HEIGHT - viewportHeight);
  };

  const selectRow = (id: string, additive: boolean) => {
    setActiveId(id);
    if (additive) {
      const current = session.getState().selection;
      session.dispatch({ type: "select", ids: current.includes(id) ? current.filter(entry => entry !== id) : [...current, id] });
      return;
    }
    session.dispatch({ type: "select", ids: [id] });
    api.handle({ method: "camera_goto", id });
  };

  const beginRename = (id: string, label: string) => {
    setActiveId(id);
    revealRow(id);
    renameCurrent.current = { id, value: label };
    setRename(renameCurrent.current);
  };
  const finishRename = (id: string, commit: boolean, restore: boolean, value?: string) => {
    const current = renameCurrent.current;
    if (current?.id !== id) return;
    renameCurrent.current = null;
    setRename(null);
    if (commit) renameEditorObject(session, id, value ?? current.value);
    if (restore) list.current?.focus();
  };
  const navigate = (event: RuneFocusedKey, keyTarget: string | undefined) => {
    if (keyTarget === undefined || event.altKey || event.ctrlKey || event.metaKey) return false;
    const at = navigableIds.indexOf(keyTarget);
    const next = event.key === "Home" ? navigableIds[0] : event.key === "End" ? navigableIds.at(-1)
      : event.key === "ArrowDown" ? navigableIds[Math.min(navigableIds.length - 1, at + 1)]
      : event.key === "ArrowUp" ? navigableIds[Math.max(0, at - 1)] : undefined;
    if (next !== undefined) {
      selectRow(next, event.shiftKey);
      revealRow(next);
      return true;
    }
    if (event.key === "Enter") {
      if (!event.repeat) api.handle({ method: "camera_goto", id: keyTarget });
      return true;
    }
    if (event.key !== "F2") return false;
    const row = rows[rowIndex.get(keyTarget) ?? -1];
    if (row !== undefined && (row.type === "treeItem" || row.type === "kindItem" && row.ids.length === 1)) beginRename(keyTarget, row.label);
    return true;
  };

  const [materialTarget, setMaterialTarget] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | typeof ROOT_DROP | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const drag = useRef<{ id: string; x: number; y: number; banned?: Set<string> } | null>(null);
  const slots = hierarchyWindow(windowTop, windowHeight, ROW_HEIGHT, rows.length, [activeId, rename?.id, drag.current?.id]
    .map(id => id == null ? -1 : rowIndex.get(id) ?? -1));
  const rowAt = (x: number, y: number) => {
    if (list.current?.containsPoint(x, y) !== true) return undefined;
    for (const [id, node] of rowNodes.current) if (node.containsPoint(x, y)) return id;
    return undefined;
  };
  const dropParent = (id: string, parentId: string | null) => {
    if (wouldCreateCycle(session.getState().document, id, parentId)) return;
    api.handle({ method: "set_parent", ids: [id], parentId });
  };
  const trackDrag = (id: string, { phase, clientX: x, clientY: y }: RuneGesture) => {
    if (phase === "up") {
      drag.current = null;
      setDragId(null);
      setDropTarget(null);
      return;
    }
    if (x === undefined || y === undefined) return;
    if (phase === "down") {
      drag.current = { id, x, y };
      return;
    }
    const start = drag.current;
    if (start?.id !== id) return;
    if (start.banned === undefined) {
      if (Math.abs(x - start.x) <= 4 && Math.abs(y - start.y) <= 4) return;
      start.banned = collectDescendants(session.getState().document, [id]);
      start.banned.add(id);
      setDragId(id);
    }
    if (list.current?.containsPoint(x, y) !== true) {
      setDropTarget(null);
      return;
    }
    const target = rowAt(x, y);
    setDropTarget(target === undefined ? ROOT_DROP : start.banned.has(target) ? null : target);
  };

  useEffect(() => {
    const over = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes(MATERIAL_DRAG_MIME) !== true) return;
      const target = rowAt(event.clientX, event.clientY);
      setMaterialTarget(target ?? null);
      if (target === undefined) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
    };
    const drop = (event: DragEvent) => {
      const materialId = event.dataTransfer?.getData(MATERIAL_DRAG_MIME);
      setMaterialTarget(null);
      if (!materialId) return;
      const target = rowAt(event.clientX, event.clientY);
      if (target === undefined) return;
      const row = rows[rowIndex.get(target) ?? -1];
      if (row === undefined || row.type === "group") return;
      event.preventDefault();
      api.handle({ method: "assign_material", ids: row.type === "treeItem" ? [row.id] : [...row.ids], materialId });
    };
    const leave = (event: DragEvent) => {
      if (event.relatedTarget === null) setMaterialTarget(null);
    };
    window.addEventListener("dragover", over, true);
    window.addEventListener("dragleave", leave, true);
    window.addEventListener("drop", drop, true);
    return () => {
      window.removeEventListener("dragover", over, true);
      window.removeEventListener("dragleave", leave, true);
      window.removeEventListener("drop", drop, true);
    };
  }, [api, rows, rowIndex]);

  return (
    <RuneView width={width ?? { fraction: 1 }} height={height ?? { fraction: 1 }} fill={colors.strip} clip>
      <RuneView padding={6} gap={4} fill={colors.bar} shrink={false}>
        <RuneView layout="row" items="center" gap={5}>
          <RuneField value={query} onChange={value => { setQuery(value); setCollapsedSearch({}); }} label="Search scene objects" placeholder="Search…" height={28} grow={1} minWidth={0}
            radius={5} fill="#191d24" border={{ width: 1, color: colors.line }} padding={[0, 7, 0, 7]} size={12} />
          <EditorRuneButton icon="plus" tooltip="Add object…" variant="button" height={28} run={onAdd} />
        </RuneView>
        <RuneView layout="row" items="center" gap={4}>
          <EditorRuneButton icon="layers" label="By kind" active={view === "kind"} height={24} padding={[0, 5, 0, 5]} run={() => setView("kind")} />
          <EditorRuneButton icon="folder" label="Tree" active={view === "tree"} height={24} padding={[0, 5, 0, 5]} run={() => setView("tree")} />
          <RuneLabel value={`${total} objects`} size={10} mono color={colors.muted} grow={1} shrink minWidth={0} align="right" />
        </RuneView>
        {view === "tree" ? <RuneLabel value="Drag to reparent · drop on empty list to unparent · F2 rename" size={10} color={colors.muted} /> : null}
      </RuneView>
      <RuneView ref={list} scroll grow={1} minHeight={0} width={{ fraction: 1 }} padding={[0, 5, 0, 5]} role="tree" label="Scene hierarchy"
        fill={dropTarget === ROOT_DROP ? "#173f4a" : colors.strip}
        onScrollMetrics={({ offsetY, viewportHeight }) => {
          if (viewportHeight <= 0) return;
          scroll.current = { offsetY, viewportHeight };
          setWindowTop(Math.floor(offsetY / ROW_HEIGHT) * ROW_HEIGHT);
          setWindowHeight(viewportHeight);
        }}
        onFocus={() => { if (immediateActive.current === null && active !== undefined) setActiveId(active); }}
        onPress={() => { if (active !== undefined) api.handle({ method: "camera_goto", id: active }); }}
        onPointerActivate={() => list.current?.focus()}
        {...(view === "tree" ? { onDrop: (id: string) => dropParent(id, null) } : {})}
        onFocusedKey={event => {
          const focused = immediateActive.current;
          return navigate(event, focused !== null && rowIndex.has(focused) ? focused : active);
        }}>
        {rows.length === 0 ? <RuneLabel value={query.length > 0 ? "No matching objects." : "No objects yet — use Add or place assets from the Content Browser."}
          size={11} color={colors.muted} align="center" padding={12} /> : slots.map(slot => {
          if ("gap" in slot) return <RuneView key={`gap:${slot.gap}`} height={slot.height} shrink={false} />;
          const row = rows[slot.row]!;
          if (row.type === "group") {
            const shown = visibility[row.kind] !== false;
            const fold = () => setCollapsedKinds(previous => ({ ...previous, [row.kind]: !row.collapsed }));
            const toggle = () => api.setVisibility({ ...api.getVisibility(), [row.kind]: !shown });
            return (
              <RuneView key={row.key} layout="row" height={ROW_HEIGHT} shrink={false} items="center">
                <EditorRuneButton icon={row.collapsed ? "chevronRight" : "chevronDown"} accessibleLabel={`${row.collapsed ? "Expand" : "Collapse"} ${row.kind}`}
                  justify="start" grow={1} minWidth={0} shrink height={ROW_HEIGHT} padding={[0, 4, 0, 4]} tabStop={false} run={fold}
                  onPointerActivate={() => { fold(); list.current?.focus(); }}>
                  <RuneLabel value={row.kind} size={11} weight={600} grow={1} minWidth={0} shrink height={15} clip />
                  <RuneLabel value={row.total} format={String} mono size={10} color={colors.muted} shrink={false} />
                </EditorRuneButton>
                <EditorRuneButton {...CONTROL} icon={shown ? "eye" : "eyeOff"} tooltip={`${shown ? "Hide" : "Show"} ${row.kind} layer`}
                  color={colors.muted} run={toggle} onPointerActivate={() => { toggle(); list.current?.focus(); }} />
              </RuneView>
            );
          }

          const tree = row.type === "treeItem";
          const ids = tree ? [row.id] : row.ids;
          const id = ids[0]!;
          const selected = tree ? selection.includes(id) : selectedId !== undefined && ids.includes(selectedId);
          const primary = activeId !== null && active === id;
          const drop = materialTarget === id || dropTarget === id;
          const hidden = ids.some(item => isEditorObjectHidden(document, item));
          const locked = ids.some(item => isEditorObjectLocked(document, item));
          const collectionOnly = locked && ids.every(item => isEditorObjectCollectionLocked(document, item) && !isEditorObjectSelfLocked(document, item));
          const eye = () => session.dispatch({ type: "setObjectFlags", ids, patch: { hidden: !hidden } });
          const lock = () => {
            if (collectionOnly) return;
            session.dispatch({ type: "setObjectFlags", ids, patch: { locked: !ids.some(item => isEditorObjectSelfLocked(document, item)) } });
          };
          const lockLabel = collectionOnly ? "Locked by collection — unlock in Collections panel" : locked ? "Unlock object" : "Lock object";
          const expanded = tree && (searchingTree ? collapsedSearch : collapsedNodes)[id] !== true;
          const fold = () => (searchingTree ? setCollapsedSearch : setCollapsedNodes)(previous => ({ ...previous, [id]: expanded }));
          const label = ids.length === 1 ? row.label : `${row.label} ×${ids.length}${selected ? ` · ${ids.indexOf(selectedId!) + 1}/${ids.length} · N next` : ""}`;
          return (
            <RuneView key={row.key} ref={node => { if (node === null) rowNodes.current.delete(id); else rowNodes.current.set(id, node); }}
              role="treeitem" label={row.label} selected={selected} activeItem={active === id} {...(tree && row.hasChildren ? { expanded } : {})}
              layout="row" items="center" height={ROW_HEIGHT} shrink={false}
              padding={[0, 0, 0, tree ? Math.min(row.depth * 12, Math.max(0, (width ?? 220) - 140)) : 20]}
              opacity={hidden || dragId === id ? 0.55 : 1} radius={4}
              fill={drop ? "#246273" : selected || primary ? "#173643" : colors.strip}
              {...(tree ? { onDrop: (child: string) => dropParent(child, id) } : {})}>
              {tree ? row.hasChildren ? (
                <EditorRuneButton {...CONTROL} width={18} minWidth={18} iconSize={10} icon={expanded ? "chevronDown" : "chevronRight"}
                  tooltip={expanded ? "Collapse children" : "Expand children"} run={fold}
                  onPointerActivate={() => { fold(); list.current?.focus(); }} />
              ) : <RuneView width={18} shrink={false} /> : null}
              {rename?.id === id ? (
                <RuneField value={rename.value} onChange={value => {
                  if (renameCurrent.current?.id !== id) return;
                  renameCurrent.current = { id, value };
                  setRename(renameCurrent.current);
                }} onSubmit={value => finishRename(id, true, true, value)}
                  onFieldLeave={(reason, value) => finishRename(id, reason !== "escape", reason === "escape", value)}
                  label="Rename object" autoFocus grow={1} minWidth={0} height={23} padding={[0, 4, 0, 4]} radius={4} fill="#122733"
                  border={{ width: 1, color: colors.cyan }} size={11} />
              ) : (
                <EditorRuneButton icon={kindIcon(row.kind)} iconSize={13} accessibleLabel={row.label} color={selected || primary ? colors.cyan : colors.ink}
                  {...(tree ? { tooltip: `${id} — drag to reparent · F2 rename · Enter frame · right-click menu`, dragValue: id, onDrag: (gesture: RuneGesture) => trackDrag(id, gesture) } : {})}
                  tabStop={false} height={ROW_HEIGHT} padding={[0, 4, 0, 4]} justify="start" grow={1} shrink minWidth={0}
                  run={() => selectRow(id, false)}
                  onFocus={() => setActiveId(id)}
                  onFocusedKey={event => navigate(event, id)}
                  onPointerActivate={event => {
                    list.current?.focus();
                    selectRow(id, event.ctrlKey || event.metaKey || event.shiftKey);
                    if (event.clickCount === 2 && ids.length === 1) beginRename(id, row.label);
                  }}
                  onContextMenu={event => {
                    setActiveId(id);
                    onRowContextMenu?.(event, id);
                  }}>
                  <RuneLabel value={label} size={11} grow={1} shrink minWidth={0} height={15} clip />
                  {tree ? <RuneLabel value={row.kind} color={colors.muted} size={9} maxWidth={54} height={13} clip /> : null}
                </EditorRuneButton>
              )}
              <EditorRuneButton {...CONTROL} iconSize={12} icon={hidden ? "eyeOff" : "eye"} tooltip={hidden ? "Show in viewport" : "Hide in viewport"}
                color={colors.muted} run={eye} onPointerActivate={() => { eye(); list.current?.focus(); }} />
              <EditorRuneButton {...CONTROL} iconSize={11} icon={locked ? "lock" : "unlock"} tooltip={lockLabel} disabled={collectionOnly}
                color={locked ? colors.amber : colors.muted} run={lock} onPointerActivate={() => { lock(); list.current?.focus(); }} />
            </RuneView>
          );
        })}
      </RuneView>
    </RuneView>
  );
});
