/** @jsxImportSource @jgengine/core/ui/jsx */
import { useEffect, useRef, useState, type ReactNode } from "@jgengine/core/ui/jsx";
import { RuneField, RuneLabel, RuneView } from "@jgengine/core/ui/rune/primitives.view";

import { EditorRuneButton, editorRuneTheme } from "./runeChrome";

export function RuneFieldRow({ label, children }: { label: string; children: ReactNode }) {
  return <RuneView layout="row" items="center" gap={8}>
    <RuneLabel value={label} size={10} color={editorRuneTheme.colors.muted} width={64} shrink={false} />
    <RuneView grow={1} minWidth={0} layout="row" items="center" gap={4}>{children}</RuneView>
  </RuneView>;
}

export function RuneTextField({ label, value, placeholder, onChange, onSubmit }: {
  label: string; value: string; placeholder?: string; onChange: (value: string) => void; onSubmit?: (value: string) => void;
}) {
  return <RuneFieldRow label={label}><RuneField label={label} value={value} onChange={onChange}
    {...(placeholder === undefined ? {} : { placeholder })} {...(onSubmit === undefined ? {} : { onSubmit })}
    grow={1} height={26} padding={5} size={11} color={editorRuneTheme.colors.ink}
    fill="#0000004d" border={{ width: 1, color: "#ffffff14" }} radius={5} /></RuneFieldRow>;
}

export function RuneBooleanField({ label, value, onChange }: { label: string; value: boolean; onChange: (value: boolean) => void }) {
  return <RuneFieldRow label={label}><EditorRuneButton label={value ? "On" : "Off"} accessibleLabel={label}
    active={value} run={() => onChange(!value)} /></RuneFieldRow>;
}

export function RuneSelectField({ label, value, options, onChange, disabled = false }: {
  label: string; value: string; options: readonly { value: string; label?: string }[]; onChange: (value: string) => void; disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const selected = options.find(option => option.value === value);
  const caption = selected?.label ?? selected?.value ?? value;
  return <RuneView gap={2}>
    <RuneFieldRow label={label}>
      <EditorRuneButton icon={open ? "chevronRight" : "chevronDown"} iconSize={10} expanded={open} justify="start"
        minWidth={0} grow={1} shrink clip height={28} padding={[0, 4, 0, 4]}
        tooltip={caption} accessibleLabel={label} disabled={disabled} run={() => setOpen(!open)}>
        <RuneLabel value={caption} grow={1} minWidth={0} height={15} size={11} clip />
      </EditorRuneButton>
    </RuneFieldRow>
    {open && !disabled ? <RuneView gap={2}>{options.map(option => <EditorRuneButton key={option.value}
      label={option.label ?? option.value} active={option.value === value} run={() => { setOpen(false); onChange(option.value); }} />)}</RuneView> : null}
  </RuneView>;
}

export function RuneNumberField({ label, value, onCommit, step = 0.1, min, max, precision = 3, axis, mixed = false, disabled = false }: {
  label: string; value: number; onCommit: (value: number) => void; step?: number; min?: number; max?: number;
  precision?: number; axis?: "x" | "y" | "z"; mixed?: boolean; disabled?: boolean;
}) {
  const format = () => mixed ? "—" : String(Number(value.toFixed(precision)));
  const [text, setText] = useState(format);
  const [editing, setEditing] = useState(false);
  const drag = useRef<{ x: number; value: number; moved: boolean } | null>(null);
  useEffect(() => { if (!editing) setText(format()); }, [value, mixed, precision, editing]);
  const commit = (raw: string) => {
    if (raw.trim() === "" || !Number.isFinite(Number(raw))) return;
    const next = Math.max(min ?? -Infinity, Math.min(max ?? Infinity, Number(raw)));
    if (mixed || next !== value) onCommit(next);
  };
  const leave = () => { setEditing(false); setText(format()); };
  const stepTo = (n: number) => {
    const next = Math.max(min ?? -Infinity, Math.min(max ?? Infinity, Number(n.toFixed(precision))));
    setText(String(next));
    if (mixed || next !== value) onCommit(next);
  };
  const color = axis === "x" ? "#fca5a5" : axis === "y" ? "#86efac" : axis === "z" ? "#93c5fd" : editorRuneTheme.colors.muted;
  return <RuneView layout="row" items="center" gap={4} grow={1} minWidth={0}>
    <RuneView height={26} padding={[0, 3, 0, 3]} justify="center" radius={4} hover="#ffffff14"
      tooltip={`Drag to adjust ${label}`} disabled={disabled} tabStop={false}
      onDrag={({ phase, clientX, cancelled }) => {
        if (phase === "down") {
          if (clientX !== undefined) drag.current = { x: clientX, value, moved: false };
          return;
        }
        const active = drag.current;
        if (active === null) return;
        if (phase === "up") {
          drag.current = null;
          return;
        }
        if (clientX === undefined || cancelled) return;
        const steps = Math.round((clientX - active.x) / 4);
        if (steps === 0 && !active.moved) return;
        active.moved = true;
        stepTo(active.value + steps * step);
      }}><RuneLabel value={label} color={color} size={10} /></RuneView>
    <RuneField label={label} value={text} disabled={disabled} onFocus={() => setEditing(true)}
      onChange={next => { setText(next); commit(next); }} onSubmit={leave} onFieldLeave={leave}
      onFocusedKey={event => {
        if (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return false;
        stepTo(value + (event.key === "ArrowUp" ? step : -step));
        return true;
      }}
      grow={1} minWidth={0} height={26} padding={5} size={11} color={editorRuneTheme.colors.ink} fill="#0000004d"
      border={{ width: 1, color: "#ffffff14" }} radius={5} />
  </RuneView>;
}
