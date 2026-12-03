/** @jsxImportSource @jgengine/core/ui/jsx */
import type { ReactNode } from "@jgengine/core/ui/jsx";
import { useRuneViewport } from "@jgengine/core/ui/rune/elements.view";
import { RuneLabel, RuneView } from "@jgengine/core/ui/rune/primitives.view";

import { EditorRuneButton, editorRuneTheme } from "./shell/runeChrome";
import type { EditorContextAction } from "./viewportContextMenu";

/** A shell-local, viewport-clamped menu and input-capturing backdrop. @internal */
export function EditorMenuSurface({ x, y, width, height, title, onClose, children }: {
  x: number; y: number; width: number; height: number; title: string; onClose: () => void; children: ReactNode;
}) {
  const viewport = useRuneViewport();
  const w = Math.max(1, Math.min(width, viewport.width - 8));
  const h = Math.max(1, Math.min(height, viewport.height - 8));
  const left = Math.max(4, Math.min(x, viewport.width - w - 4));
  const top = Math.max(4, Math.min(y, viewport.height - h - 4));
  return (
    <RuneView pin={[0, 0, 0, 0]} modal onBack={onClose} label={title} role="menu">
      <RuneView pin={[0, 0, 0, 0]} tabStop={false} onPointerActivate={onClose} onContextMenu={() => {}} />
      <RuneView pin={[left, top, null, null]} width={w} height={h} clip radius={7} fill="#171b21"
        border={{ width: 1, color: "#ffffff22" }} shadow={{ y: 8, blur: 24, color: "#00000099" }}
        tabStop={false} onContextMenu={() => {}} onPointerActivate={() => {}}>
        <RuneLabel value={title} width={{ fraction: 1 }} height={24} shrink={false} padding={[4, 9, 4, 9]}
          size={10} color={editorRuneTheme.colors.subtle} weight={650} fill="#1e232b" />
        {children}
      </RuneView>
    </RuneView>
  );
}

/** Shell-local viewport and hierarchy context actions. The host owns dispatch. @internal */
export function EditorContextMenu({ x, y, actions, onPick, onClose }: {
  x: number;
  y: number;
  actions: readonly EditorContextAction[];
  onPick: (action: EditorContextAction) => void;
  onClose: () => void;
}) {
  return (
    <EditorMenuSurface x={x} y={y} width={212} height={32 + actions.length * 27 + actions.filter(action => action.separatorBefore).length * 6}
      title="Editor" onClose={onClose}>
      <RuneView scroll grow={1} minHeight={0} width={{ fraction: 1 }} padding={4}>
        {actions.map((action, index) => (
          <RuneView key={`${action.id}-${index}`} shrink={false}>
            {action.separatorBefore === true ? <RuneView height={6} shrink={false} justify="center"><RuneView height={1} fill={editorRuneTheme.colors.line} /></RuneView> : null}
            <EditorRuneButton role="menuitem" label={action.label} width={{ fraction: 1 }} height={27} padding={[0, 7, 0, 7]} justify="start"
              disabled={action.disabled === true} onContextMenu={() => {}} run={() => onPick(action)} />
          </RuneView>
        ))}
      </RuneView>
    </EditorMenuSurface>
  );
}
