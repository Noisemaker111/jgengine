/** @jsxImportSource @jgengine/core/ui/jsx */
import { useMemo, useState } from "@jgengine/core/ui/jsx";
import { RuneField, RuneLabel, RuneView } from "@jgengine/core/ui/rune/primitives.view";

import { EditorMenuSurface } from "./EditorContextMenu";
import type { ParentCandidate } from "./parentCandidates";
import { EditorRuneButton, editorRuneTheme } from "./shell/runeChrome";

/** Searchable, cycle-safe parent targets supplied by the host. @internal */
export function ParentPickerMenu({ x, y, candidates, onPick, onClose }: {
  x: number;
  y: number;
  candidates: readonly ParentCandidate[];
  onPick: (parentId: string | null) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q.length === 0 ? candidates : candidates.filter(entry => entry.label.toLowerCase().includes(q) || entry.id.toLowerCase().includes(q));
  }, [candidates, query]);
  const height = Math.min(288, 66 + Math.max(2, candidates.length + 1) * 27);

  return (
    <EditorMenuSurface x={x} y={y} width={270} height={height} title="Parent to…" onClose={onClose}>
      <RuneView padding={5} shrink={false}>
        <RuneField autoFocus value={query} onChange={setQuery} label="Filter parent candidates" placeholder="Search objects…"
          onFieldLeave={reason => { if (reason === "escape") onClose(); }} onContextMenu={() => {}}
          height={28} padding={[0, 6, 0, 6]} fill="#15181e" radius={4} border={{ width: 1, color: editorRuneTheme.colors.line }} />
      </RuneView>
      <RuneView scroll grow={1} minHeight={0} width={{ fraction: 1 }} padding={4}>
        <EditorRuneButton label="— none (root) —" width={{ fraction: 1 }} height={27} justify="start" padding={[0, 7, 0, 7]}
          onContextMenu={() => {}} run={() => onPick(null)} />
        {filtered.length === 0 ? <RuneLabel value={candidates.length === 0 ? "No valid parents (would create a cycle)." : "No matches."}
          size={11} color={editorRuneTheme.colors.muted} padding={7} /> : filtered.map(entry => (
          <EditorRuneButton key={entry.id} accessibleLabel={entry.label === entry.id ? entry.id : `${entry.label} (${entry.id})`}
            width={{ fraction: 1 }} height={27} justify="start" padding={[0, 7, 0, 7]} onContextMenu={() => {}} run={() => onPick(entry.id)}>
            <RuneLabel value={entry.label} grow={1} shrink minWidth={0} height={15} size={12} clip />
            {entry.label === entry.id ? null : <RuneLabel value={entry.id} maxWidth={96} height={13} size={10} mono clip color={editorRuneTheme.colors.muted} />}
          </EditorRuneButton>
        ))}
      </RuneView>
    </EditorMenuSurface>
  );
}
