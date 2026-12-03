/** @jsxImportSource @jgengine/core/ui/jsx */
import { useState, type ReactNode } from "@jgengine/core/ui/jsx";
import { RuneLabel, RuneView } from "@jgengine/core/ui/rune/primitives.view";
import { useDebouncedCommit } from "@jgengine/core/ui/useDebouncedCommit.view";

import { InspectorRange } from "./inspectorRange";
import { EditorRuneButton, editorRuneTheme } from "./runeChrome";

const { bar, line, ink, muted, cyan } = editorRuneTheme.colors;
const shieldWorldInput = () => {};

export function RuneWorkspacePanel({ label, width, height, actions, children }: {
  label: string; width: number; height: number; actions?: ReactNode; children: ReactNode;
}) {
  if (width <= 0 || height <= 0) return null;
  return <RuneView role="region" label={label} width={width} height={height} clip fill={bar} radius={8}
    border={{ width: 1, color: line }} onHover={shieldWorldInput} tabStop={false}>
    <RuneView layout="row" items="center" justify="between" height={34} padding={[0, 8, 0, 10]} shrink={false}>
      <RuneLabel value={label} color={ink} weight={650} />
      {actions}
    </RuneView>
    <RuneView scroll height={Math.max(0, height - 36)}>
      <RuneView gap={9} padding={[4, 10, 10, 10]} shrink={false}>{children}</RuneView>
    </RuneView>
  </RuneView>;
}

export function WorkspaceNote({ children, color = muted }: { children: string; color?: string }) {
  return <RuneLabel value={children} size={11} color={color} />;
}

export function WorkspaceLabel({ children }: { children: string }) {
  return <RuneLabel value={children} size={11} color={ink} weight={600} />;
}

export function WorkspaceRange({ label, value, min, max, step, onChange, format = v => v.toFixed(2) }: {
  label: string; value: number; min: number; max: number; step: number;
  onChange: (value: number) => void; format?: (value: number) => string;
}) {
  const binding = useDebouncedCommit(value, onChange);
  return <RuneView gap={3}>
    <RuneView layout="row" justify="between">
      <WorkspaceNote>{label}</WorkspaceNote>
      <RuneLabel value={format(binding.value)} size={11} mono color={cyan} />
    </RuneView>
    <InspectorRange showValue={false} label={label} value={binding.value} min={min} max={max} step={step}
      onChange={binding.onInput} onCommit={binding.flush} />
  </RuneView>;
}

export function WorkspaceToggle({ label, value, onChange }: {
  label: string; value: boolean; onChange: (value: boolean) => void;
}) {
  return <EditorRuneButton accessibleLabel={label} active={value} height={26} variant="button"
    justify="start" padding={[0, 7, 0, 7]} run={() => onChange(!value)}>
    <RuneLabel value={label} size={11} grow={1} minWidth={0} />
    <RuneLabel value={value ? "On" : "Off"} size={10} shrink={false} color={value ? cyan : muted} />
  </EditorRuneButton>;
}

export function WorkspaceSelect({ label, value, options, onChange }: {
  label: string; value: string; options: readonly { value: string; label: string }[]; onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const selected = options.find(option => option.value === value)?.label ?? value;
  return <RuneView gap={3}>
    <WorkspaceLabel>{label}</WorkspaceLabel>
    <EditorRuneButton label={selected} accessibleLabel={`${label}: ${selected}`}
      expanded={open} icon={open ? "chevronDown" : "chevronRight"} iconSize={10} variant="button" height={26}
      justify="start" padding={[0, 5, 0, 5]} size={11} run={() => setOpen(!open)} />
    {open ? options.map(option => <EditorRuneButton key={option.value} label={option.label}
      active={option.value === value} variant="button" height={26} size={11}
      run={() => { setOpen(false); onChange(option.value); }} />) : null}
  </RuneView>;
}
