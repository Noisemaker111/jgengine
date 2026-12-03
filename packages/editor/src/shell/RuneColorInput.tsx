/** @jsxImportSource @jgengine/core/ui/jsx */
import { useState } from "@jgengine/core/ui/jsx";
import { RuneField, RuneLabel, RuneView } from "@jgengine/core/ui/rune/primitives.view";

import { InspectorRange } from "./inspectorRange";
import { EditorRuneButton, editorRuneTheme } from "./runeChrome";

function parseHex(value: string): string | undefined {
  if (/^#[0-9a-f]{6}$/i.test(value)) return value;
  if (/^#[0-9a-f]{3}$/i.test(value)) return "#" + [...value.slice(1)].map(c => c.repeat(2)).join("");
  return undefined;
}

export function editorHexColor(value: string, fallback = "#000000"): string {
  return parseHex(value) ?? fallback;
}

export function RuneColorInput({ label, value, fallback, onChange, flush }: {
  label: string; value: string | undefined; fallback?: string; onChange: (value: string) => void; flush?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const hex = editorHexColor(value ?? "", fallback);
  const finish = () => { flush?.(); setDraft(null); };
  const channels = [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16));
  return <RuneView gap={3} grow={1} minWidth={0}>
    <RuneView layout="row" items="center" gap={4}>
      <RuneField label={label} value={draft ?? value ?? ""} placeholder="#rrggbb" grow={1} minWidth={0}
        height={26} padding={5} size={11} color={editorRuneTheme.colors.ink} fill="#0000004d"
        border={{ width: 1, color: "#ffffff14" }} radius={5}
        onChange={next => {
          setDraft(next);
          const normalized = parseHex(next);
          if (normalized !== undefined && normalized !== value) onChange(normalized);
        }} onSubmit={finish} onFieldLeave={finish} />
      <EditorRuneButton tooltip={`Pick ${label}`} expanded={open} border={{ width: 1, color: "#ffffff40" }}
        minWidth={26} height={26} fill={hex} hover={hex} run={() => { finish(); setOpen(!open); }} />
    </RuneView>
    {open ? (["Red", "Green", "Blue"] as const).map((channel, index) => <RuneView key={channel} gap={2}>
      <RuneLabel value={`${channel} ${channels[index]}`} size={10} color={editorRuneTheme.colors.muted} />
      <InspectorRange showValue={false} label={`${label} ${channel.toLowerCase()}`} min={0} max={255} step={1} value={channels[index]!}
        onChange={next => onChange("#" + channels.map((c, i) => (i === index ? next : c).toString(16).padStart(2, "0")).join(""))}
        onCommit={finish} />
    </RuneView>) : null}
  </RuneView>;
}
