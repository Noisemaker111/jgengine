/** @jsxImportSource @jgengine/core/ui/jsx */
import { useEffect, useMemo, useRef, useState } from "@jgengine/core/ui/jsx";
import type { RuneElement, RuneGesture } from "@jgengine/core/ui/rune/element";
import { useRuneViewport } from "@jgengine/core/ui/rune/elements.view";
import { RuneAction, RuneField, RuneLabel, RuneView } from "@jgengine/core/ui/rune/primitives.view";

import {
  filterPaletteCommands,
  loadRecentCommandIds,
  pushRecentCommandId,
  type PaletteCommand,
} from "./commandRegistry";

const ROW_HEIGHT = 28;

/** Search and run editor commands or jump to a scene object (Ctrl/Cmd+K). */
export function CommandPalette({
  commands,
  onClose,
  initialQuery = "",
}: {
  commands: readonly PaletteCommand[];
  onClose: () => void;
  /** Pre-filled filter (e.g. "add " to open straight into placement commands). */
  initialQuery?: string;
}) {
  const { width, height } = useRuneViewport();
  const [query, setQuery] = useState(initialQuery);
  const [cursor, setCursor] = useState(0);
  const [recentIds] = useState(loadRecentCommandIds);
  const rows = useRef(new Map<string, RuneElement>());
  const closed = useRef(false);
  const filtered = useMemo(() => filterPaletteCommands(commands, query, recentIds).slice(0, 40), [commands, query, recentIds]);
  const selected = filtered[Math.min(cursor, filtered.length - 1)];

  const panelWidth = Math.min(520, Math.floor(width * 0.92));
  const left = Math.floor((width - panelWidth) / 2);
  const top = Math.floor(height * 0.12);
  const listHeight = Math.min(Math.max(44, filtered.length * ROW_HEIGHT + 12), Math.floor(height * 0.46));
  const panelHeight = 42 + listHeight;

  const close = () => {
    if (closed.current) return;
    closed.current = true;
    onClose();
  };
  const run = (command: PaletteCommand | undefined) => {
    if (command === undefined || closed.current) return;
    pushRecentCommandId(command.id);
    close();
    command.run();
  };

  useEffect(() => {
    if (selected !== undefined) rows.current.get(selected.id)?.scrollIntoView();
  }, [selected?.id]);

  useEffect(() => {
    const moveSelection = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const delta = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
      if (delta !== 0) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setCursor((value) => Math.max(0, Math.min(filtered.length - 1, Math.min(value, filtered.length - 1) + delta)));
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        event.stopImmediatePropagation();
        close();
      }
    };
    const backFromField = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.isComposing) close();
    };
    window.addEventListener("keydown", moveSelection, true);
    window.addEventListener("keyup", backFromField, true);
    return () => {
      window.removeEventListener("keydown", moveSelection, true);
      window.removeEventListener("keyup", backFromField, true);
    };
  }, [filtered.length, onClose]);

  const dismissBackdrop = ({ phase, cancelled, x, y, width: w, height: h }: RuneGesture) => {
    if (phase !== "up" || cancelled || x < 0 || x >= w || y < 0 || y >= h) return;
    if (x < left || x >= left + panelWidth || y < top || y >= top + panelHeight) close();
  };

  return (
    <RuneView pin={[0, 0, 0, 0]} modal onBack={close} label="Command palette" role="dialog">
      <RuneView pin={[0, 0, 0, 0]} fill="#00000080" onDrag={dismissBackdrop} />
      <RuneView pin={[left, top, null, null]} width={panelWidth} height={panelHeight} radius={8} clip
        border={{ width: 1, color: "#ffffff22" }} fill="#14171d" shadow={{ y: 8, blur: 24, color: "#00000099" }}>
        <RuneView layout="row" width={{ fraction: 1 }} height={42} gap={6} padding={[4, 8, 4, 8]} items="center" fill="#181c23">
          <RuneField value={query} onChange={(value) => { setQuery(value); setCursor(0); }}
            onSubmit={(value) => run(value === query ? selected : filterPaletteCommands(commands, value, recentIds)[0])}
            label="Search commands and objects" placeholder="Search commands, tools, or objects…" autoFocus
            grow={1} shrink minWidth={0} height={32} padding={[0, 6, 0, 6]} size={13} color="#f1f5f9" radius={4} />
          <RuneAction run={close} label="Close command palette" width={32} height={24} items="center" justify="center"
            radius={4} fill="#242a34" hover="#313845" color="#a0aec0" size={10}>Esc</RuneAction>
        </RuneView>
        <RuneView scroll width={{ fraction: 1 }} height={listHeight} padding={6} label="Commands">
          {filtered.length === 0 ? (
            <RuneLabel height={32} width={{ fraction: 1 }} align="center" size={12} color="#a0aec0">No commands match “{query}”.</RuneLabel>
          ) : filtered.map((command, index) => (
            <RuneAction key={command.id} label={command.title} run={() => run(command)}
              ref={(row) => { if (row === null) rows.current.delete(command.id); else rows.current.set(command.id, row); }}
              onFocus={() => setCursor(index)} layout="row" height={ROW_HEIGHT} width={{ fraction: 1 }}
              padding={[0, 8, 0, 8]} gap={8} items="center" radius={4} hover="#263541"
              fill={selected === command ? "#203c48" : "#14171d"} color={selected === command ? "#d5f8ff" : "#d4dce7"}>
              <RuneLabel value={command.group.toUpperCase()} width={62} height={13} size={9} color="#9ca9b9" clip />
              <RuneLabel value={command.title} grow={1} shrink minWidth={0} height={16} size={12} clip />
              {command.kbd === undefined ? null : <RuneLabel value={command.kbd} size={9} mono color="#9ca9b9" />}
            </RuneAction>
          ))}
        </RuneView>
      </RuneView>
    </RuneView>
  );
}
