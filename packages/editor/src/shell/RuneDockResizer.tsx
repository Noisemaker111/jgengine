/** @jsxImportSource @jgengine/core/ui/jsx */
import { useRef } from "@jgengine/core/ui/jsx";
import { RuneView } from "@jgengine/core/ui/rune/primitives.view";

import { editorRuneTheme } from "./runeChrome";

export const DOCK_RESIZER_WIDTH = 6;

export function RuneDockResizer({ label, left, top, height, sign, onResize }: {
  label: string; left: number; top: number; height: number; sign: 1 | -1; onResize: (delta: number) => void;
}) {
  const last = useRef<number | null>(null);
  return <RuneView pin={[left, top, null, null]} width={DOCK_RESIZER_WIDTH} height={height} role="separator" orientation="vertical" label={label}
    fill={editorRuneTheme.colors.strip} hover="#205769" onPress={() => {}}
    onDrag={({ phase, clientX, cancelled }) => {
      if (phase === "up" || cancelled) { last.current = null; return; }
      if (clientX === undefined) return;
      const prior = last.current;
      last.current = clientX;
      if (phase === "move" && prior !== null && prior !== clientX) onResize((clientX - prior) * sign);
    }}
    onFocusedKey={event => {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return false;
      onResize((event.key === "ArrowRight" ? 16 : -16) * sign);
      return true;
    }} />;
}
