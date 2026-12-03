/** @jsxImportSource @jgengine/core/ui/jsx */
import { useState } from "@jgengine/core/ui/jsx";
import { createRoot } from "@jgengine/core/ui/jsx/client.view";
import { RuneViewport } from "@jgengine/core/ui/rune/elements.view";
import { RuneRoot, RuneView } from "@jgengine/core/ui/rune/primitives.view";

import { EditorContextMenu } from "../src/EditorContextMenu";
import { ParentPickerMenu } from "../src/ParentPickerMenu";
import { listParentCandidates } from "../src/parentCandidates";
import { createEditorHost } from "../src/session";
import { buildEditorContextMenu } from "../src/viewportContextMenu";
import { HierarchyPanel } from "../src/shell/HierarchyPanel";
import { editorRuneTheme } from "../src/shell/runeChrome";

const large = new URLSearchParams(location.search).has("large");
const { api, session } = createEditorHost({
  gameId: "hierarchy-fixture",
  publishGlobal: false,
  layers: {
    markers: large ? Array.from({ length: 2_000 }, (_, index) => {
      const suffix = String(index).padStart(4, "0");
      return { id: `object-${suffix}`, label: `Object ${suffix}`, kind: "prop", position: { x: index, y: 0, z: 0 } };
    }) : [
      { id: "alpha", label: "Alpha", kind: "prop", position: { x: 0, y: 0, z: 0 } },
      { id: "beta", label: "Beta", kind: "prop", position: { x: 1, y: 0, z: 0 } },
      { id: "gamma", label: "Gamma", kind: "prop", position: { x: 2, y: 0, z: 0 } },
    ],
  },
});
const cameras: string[] = [];
const requests: string[] = [];
const wrappedApi = {
  ...api, handle: ((request) => {
    requests.push(request.method);
    if (request.method === "camera_goto" && request.id !== undefined) cameras.push(request.id);
    return api.handle(request);
  }) as typeof api.handle,
};

function Fixture() {
  const [menu, setMenu] = useState<{ id: string; x: number; y: number; parent: boolean } | null>(null);
  return (
    <RuneViewport width={640} height={460}>
      <RuneRoot theme={editorRuneTheme} tabNavigation>
        <RuneView pin={[0, 0, null, null]} width={285} height={425}>
          <HierarchyPanel session={session} api={wrappedApi} width={285} height={425} onAdd={() => {}}
            onRowContextMenu={({ clientX: x, clientY: y }, id) => {
              if (!session.getState().selection.includes(id)) session.dispatch({ type: "select", ids: [id] });
              setMenu({ id, x, y, parent: false });
            }} />
        </RuneView>
        {menu === null ? null : menu.parent ? (
          <ParentPickerMenu x={menu.x} y={menu.y} candidates={listParentCandidates(session.getState().document, [menu.id])}
            onClose={() => setMenu(null)} onPick={parentId => {
              api.handle({ method: "set_parent", ids: [menu.id], parentId });
              setMenu(null);
            }} />
        ) : (
          <EditorContextMenu x={menu.x} y={menu.y} actions={buildEditorContextMenu({ hitId: menu.id, selection: session.getState().selection, canPaste: false })}
            onClose={() => setMenu(null)} onPick={action => {
              setMenu(action.id === "parentTo" ? { ...menu, parent: true } : null);
            }} />
        )}
      </RuneRoot>
    </RuneViewport>
  );
}

Object.assign(window, {
  hierarchyFixture: {
    selection: () => session.getState().selection,
    markers: () => session.getState().document.markers.map(({ id, label, parentId, hidden, meta }) => ({ id, label, parentId, hidden, materialId: meta?.["materialId"] })),
    visibility: api.getVisibility,
    cameras,
    requests,
  },
});
createRoot(document.body).render(<Fixture />);
