/** @jsxImportSource @jgengine/core/ui/jsx */
import { useRef } from "@jgengine/core/ui/jsx";
import { RuneAction, RuneLabel, RuneView } from "@jgengine/core/ui/rune/primitives.view";

import { EditorRuneButton, editorRuneTheme } from "./runeChrome";

export function InspectorRange({ label, value, min, max, step, unit = "", showValue = true, onChange, onCommit }: {
  label: string; value: number; min: number; max: number; step: number; unit?: string; showValue?: boolean;
  onChange: (value: number) => void; onCommit: () => void;
}) {
  const { muted, cyan } = editorRuneTheme.colors;
  const clamp = (next: number) => Math.max(min, Math.min(max, Number(next.toFixed(8))));
  const adjust = (delta: number) => { onChange(clamp(value + delta * step)); onCommit(); };
  const span = max - min;
  const increment = step > 0 ? step : 1;
  const dragValue = useRef<number | null>(null);
  return <RuneView gap={4}>
    {showValue ? <RuneView layout="row" justify="between">
      <RuneLabel value={label} size={10} color={muted} />
      <RuneLabel value={`${value.toFixed(step >= 1 ? 0 : 2)}${unit}`} size={11} color={cyan} mono />
    </RuneView> : null}
    <RuneView layout="row" items="center" gap={5}>
      <EditorRuneButton label="−" accessibleLabel={`Decrease ${label}`} height={24} run={() => adjust(-1)} />
      <RuneAction role="slider" label={label} range={{ min, max, value }} grow={1} height={24} radius={4} fill="#172c2a" run={() => {}}
        onAdjust={adjust}
        onFocusedKey={({ key }) => {
          if (key === "Home" || key === "End") {
            onChange(key === "Home" ? min : max);
            onCommit();
          } else if (key === "ArrowUp" || key === "ArrowRight") adjust(1);
          else if (key === "ArrowDown" || key === "ArrowLeft") adjust(-1);
          else return false;
          return true;
        }}
        onDrag={({ phase, x, width, cancelled }) => {
          if (phase === "down") dragValue.current = value;
          if (!cancelled && width > 0 && span > 0) {
            const fraction = Math.max(0, Math.min(1, x / width));
            const next = fraction === 1 ? max : clamp(min + Math.round(fraction * span / increment) * increment);
            if (next !== dragValue.current) {
              dragValue.current = next;
              onChange(next);
            }
          }
          if (phase === "up") {
            dragValue.current = null;
            onCommit();
          }
        }}>
        <RuneView width={{ fraction: span > 0 ? (clamp(value) - min) / span : 0 }} height={24} radius={4} fill="#285c4d" />
      </RuneAction>
      <EditorRuneButton label="+" accessibleLabel={`Increase ${label}`} height={24} run={() => adjust(1)} />
    </RuneView>
  </RuneView>;
}
