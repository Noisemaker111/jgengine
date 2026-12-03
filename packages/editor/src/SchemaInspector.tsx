/** @jsxImportSource @jgengine/core/ui/jsx */
import { useEffect, useState } from "@jgengine/core/ui/jsx";
import { childParamGroups, parseParams, presetBackedMeta, randomizeGroupParams, resetGroupParams, sampleCurve, type CurvePoint, type GradientStop, type ParamField, type ParamGroup, type ParamSchema, type WeightedParamEntry } from "@jgengine/core/generator/paramSchema";
import { RuneField, RuneGlyph, RuneLabel, RuneView } from "@jgengine/core/ui/rune/primitives.view";
import { useDebouncedCommit } from "@jgengine/core/ui/useDebouncedCommit.view";
import { EditorRuneButton, editorRuneTheme } from "./shell/runeChrome";
import { RuneBooleanField, RuneSelectField } from "./shell/runeFields";
import { editorHexColor, RuneColorInput } from "./shell/RuneColorInput";
import { InspectorRange } from "./shell/inspectorRange";

export type MetaPatch = (patch: Record<string, unknown>, coalesce: string) => void;

const labelOf = (field: ParamField) => field.label ?? field.key;
const micro = editorRuneTheme.colors.muted;

function Input({ label, value, onChange, flush, numeric = false, min, max, placeholder }: {
  label: string; value: string | number; onChange: (value: string) => void; flush: () => void;
  numeric?: boolean; min?: number; max?: number; placeholder?: string;
}) {
  const [text, setText] = useState(String(value));
  const [editing, setEditing] = useState(false);
  useEffect(() => { if (!editing) setText(String(value)); }, [value, editing]);
  const accept = (next: string) => {
    setText(next);
    if (numeric && (next.trim() === "" || !Number.isFinite(Number(next)))) return;
    if (numeric) {
      const n = Number(next);
      onChange(String(Math.max(min ?? -Infinity, Math.min(max ?? Infinity, n))));
    } else onChange(next);
  };
  const leave = () => { setEditing(false); flush(); setText(String(value)); };
  return <RuneField label={label} value={text} onChange={accept} onFocus={() => setEditing(true)}
    {...{ onFieldLeave: leave }} onSubmit={leave} {...(placeholder === undefined ? {} : { placeholder })}
    grow={1} height={26} padding={5} size={11} color={editorRuneTheme.colors.ink}
    fill="#0000004d" border={{ width: 1, color: "#ffffff14" }} radius={5} />;
}

function ScalarField({ field, value, onMeta }: { field: Exclude<ParamField, { type: "action" | "weightedList" | "curve" | "gradient" | "bool" | "select" }>; value: string | number; onMeta: MetaPatch }) {
  const binding = useDebouncedCommit(value, next => onMeta({ [field.key]: next }, `kind:${field.key}`));
  const label = labelOf(field);
  const change = (text: string) => binding.onInput(field.type === "number" || field.type === "range" ? Number(text) : text);
  return <RuneView gap={3}>
    <RuneView layout="row" items="center" gap={6}>
      <RuneLabel value={label} size={10} color={micro} width={80} shrink={false} />
      {field.type === "color" ? <RuneColorInput label={label} value={String(binding.value)} onChange={change} flush={binding.flush} /> :
      <Input label={label} value={binding.value} onChange={change} flush={binding.flush}
        {...(field.type === "number" || field.type === "range" ? { numeric: true } : {})}
        {...(field.type === "range" ? { min: field.min, max: field.max } : {})}
        {...(field.type === "seed" ? { placeholder: "reroll…" } : {})} />}
      {field.type === "range" && field.unit !== undefined ? <RuneLabel value={field.unit} size={10} color={micro} /> : null}
      {field.type === "seed" ? <EditorRuneButton icon="rotate" tooltip="Reroll seed" run={() => { binding.flush(); const local = String(binding.value); onMeta({ [field.key]: `r${Math.abs(Math.round((local.length + 1) * 2654435761)).toString(36).slice(0, 6)}${local.length}` }, `kind:${field.key}`); }} /> : null}
    </RuneView>
    {field.type === "range" ? <InspectorRange showValue={false} label={label} value={Number(binding.value)} min={field.min} max={field.max} step={field.step ?? ((field.max - field.min) / 100 || 1)} onChange={binding.onInput} onCommit={binding.flush} /> : null}
  </RuneView>;
}

function CompositeField({ field, value, onMeta }: { field: Extract<ParamField, { type: "weightedList" | "curve" | "gradient" }>; value: unknown; onMeta: MetaPatch }) {
  const list = Array.isArray(value) ? value : [];
  const binding = useDebouncedCommit(list, next => onMeta({ [field.key]: next }, `kind:${field.key}`));
  const setNow = (next: unknown[]) => { binding.onInput(next); binding.flush(); };
  const update = (index: number, key: string, next: unknown) => binding.onInput(binding.value.map((entry, i) => i === index ? { ...entry, [key]: next } : entry));
  const rows = binding.value as (WeightedParamEntry | CurvePoint | GradientStop)[];
  const points = field.type === "curve" ? [...rows as CurvePoint[]].sort((a, b) => a.x - b.x) : [];
  const stops = field.type === "gradient" ? [...rows as GradientStop[]].sort((a, b) => a.at - b.at) : [];
  const min = field.type === "curve" ? field.min ?? 0 : 0, max = field.type === "curve" ? field.max ?? 1 : 1;
  const path = Array.from({ length: 33 }, (_, i) => `${i === 0 ? "M" : "L"}${(i / 32 * 100).toFixed(1)},${((1 - (sampleCurve(points, i / 32) - min) / (max - min || 1)) * 40).toFixed(1)}`).join(" ");
  return <RuneView gap={3}>
    <RuneLabel value={labelOf(field)} size={10} color={micro} />
    {field.type === "curve" ? <RuneGlyph artwork={`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 40"><path d="${path}" fill="none" stroke="#6ee7b7" stroke-width="1.2"/></svg>`} width={{ fraction: 1 }} height={40} /> : null}
    {stops.length === 0 ? null : <RuneGlyph width={{ fraction: 1 }} height={12}
      artwork={`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 8" preserveAspectRatio="none"><defs><linearGradient id="r">${stops.map(stop => `<stop offset="${Math.max(0, Math.min(1, stop.at))}" stop-color="${editorHexColor(stop.color)}"/>`).join("")}</linearGradient></defs><rect width="100" height="8" fill="url(#r)"/></svg>`} />}
    {rows.map((entry, index) => <RuneView key={index} gap={2}>
      <RuneView layout="row" gap={3} items="center">
      {field.type === "weightedList" ? <>
        <Input label={`${labelOf(field)} item ${index + 1}`} value={(entry as WeightedParamEntry).item} placeholder={field.itemLabel ?? "id"} onChange={v => update(index, "item", v)} flush={binding.flush} />
        <Input label={`${labelOf(field)} weight ${index + 1}`} value={(entry as WeightedParamEntry).weight} numeric min={0} onChange={v => update(index, "weight", Number(v))} flush={binding.flush} />
      </> : field.type === "curve" ? <>
        <Input label={`${labelOf(field)} x ${index + 1}`} value={(entry as CurvePoint).x} numeric min={0} max={1} onChange={v => update(index, "x", Number(v))} flush={binding.flush} />
        <Input label={`${labelOf(field)} y ${index + 1}`} value={(entry as CurvePoint).y} numeric min={min} max={max} onChange={v => update(index, "y", Number(v))} flush={binding.flush} />
      </> : <>
        <Input label={`${labelOf(field)} position ${index + 1}`} value={(entry as GradientStop).at} numeric min={0} max={1} onChange={v => update(index, "at", Number(v))} flush={binding.flush} />
        <RuneColorInput label={`${labelOf(field)} color ${index + 1}`} value={(entry as GradientStop).color} onChange={v => update(index, "color", v)} flush={binding.flush} />
      </>}
      <EditorRuneButton label="×" accessibleLabel={`Remove ${labelOf(field)} row ${index + 1}`} disabled={rows.length <= (field.type === "curve" ? 2 : 1)} run={() => setNow(rows.filter((_, i) => i !== index))} />
      </RuneView>
      {field.type === "gradient" ? <InspectorRange showValue={false} label={`${labelOf(field)} position ${index + 1}`} value={(entry as GradientStop).at} min={0} max={1} step={0.01}
        onChange={next => update(index, "at", next)} onCommit={binding.flush} /> : null}
    </RuneView>)}
    <EditorRuneButton label="+ row" accessibleLabel={`Add ${labelOf(field)} row`} run={() => setNow([...rows, field.type === "weightedList" ? { item: "", weight: 1 } : field.type === "curve" ? { x: 0.5, y: sampleCurve(points, 0.5) } : { at: 0.5, color: (rows as GradientStop[]).slice().sort((a, b) => a.at - b.at)[0]?.color ?? "#888888" }])} />
  </RuneView>;
}

function FieldRow({ field, meta, schema, onMeta }: { field: ParamField; meta: Record<string, unknown> | undefined; schema: ParamSchema; onMeta: MetaPatch }) {
  if (field.type === "action") return <EditorRuneButton icon={field.action === "randomize" ? "sparkle" : "undo"} label={labelOf(field)} run={() => onMeta(field.action === "randomize" ? randomizeGroupParams(schema, field.group, Math.random) : resetGroupParams(schema, field.group), `${field.action}:${field.group ?? "all"}`)} />;
  const value = parseParams({ fields: [field] }, meta)[field.key];
  if (field.type === "bool") return <RuneBooleanField label={labelOf(field)} value={value as boolean} onChange={next => onMeta({ [field.key]: next }, `kind:${field.key}`)} />;
  if (field.type === "select") return <RuneSelectField label={labelOf(field)} value={value as string} options={field.options} onChange={next => onMeta({ [field.key]: next }, `kind:${field.key}`)} />;
  if (field.type === "weightedList" || field.type === "curve" || field.type === "gradient") return <CompositeField field={field} value={value} onMeta={onMeta} />;
  return <ScalarField field={field} value={value as string | number} onMeta={onMeta} />;
}

function groupHasFields(schema: ParamSchema, groupId: string, visible: readonly ParamField[]): boolean {
  return visible.some(field => field.group === groupId) || childParamGroups(schema, groupId).some(child => groupHasFields(schema, child.id, visible));
}

function GroupSection({ group, accent, visible, schema, meta, onMeta }: { group: ParamGroup; accent: string; visible: readonly ParamField[]; schema: ParamSchema; meta: Record<string, unknown> | undefined; onMeta: MetaPatch }) {
  const [collapsed, setCollapsed] = useState(group.collapsed ?? false);
  return <RuneView gap={4} padding={5} border={{ width: 1, color: "#ffffff14" }} radius={6}>
    <EditorRuneButton icon={collapsed ? "chevronRight" : "chevronDown"} expanded={!collapsed}
      label={group.label} color={accent} run={() => setCollapsed(!collapsed)} />
    {collapsed ? null : <RuneView gap={6}>
      {visible.filter(field => field.group === group.id).map(field => <FieldRow key={field.key} field={field} meta={meta} schema={schema} onMeta={onMeta} />)}
      {childParamGroups(schema, group.id).filter(child => groupHasFields(schema, child.id, visible)).map(child => <GroupSection key={child.id} group={child} accent={accent} visible={visible} schema={schema} meta={meta} onMeta={onMeta} />)}
    </RuneView>}
  </RuneView>;
}

export function SchemaInspector({ schema, label, accent = "#34d399", note, meta, onMeta, hideKeys }: {
  schema: ParamSchema; label: string; accent?: string; note?: string | undefined; meta: Record<string, unknown> | undefined; onMeta: MetaPatch; hideKeys?: readonly string[];
}) {
  const groups = schema.groups ?? [], grouped = new Set(groups.map(group => group.id));
  const backed = presetBackedMeta(schema, meta), hidden = new Set(hideKeys ?? []);
  const visible = schema.fields.filter(field => !hidden.has(field.key));
  const presets = schema.presets ?? [], key = schema.presetKey;
  const headings = [...new Set(presets.flatMap(preset => preset.group === undefined ? [] : [preset.group]))];
  const orderedPresets = [...presets.filter(preset => preset.group === undefined), ...headings.flatMap(heading => presets.filter(preset => preset.group === heading))];
  const current = key === undefined ? undefined : backed?.[key];
  return <RuneView gap={7} padding={10} border={{ width: 1, color: `${accent}26` }} fill={`${accent}10`} radius={8}>
    <RuneLabel value={label} size={10} weight={600} color={accent} />
    {presets.length === 0 ? null : <RuneSelectField label={key ?? "preset"} value={typeof current === "string" ? current : "apply preset…"}
      options={orderedPresets.map(preset => ({ value: preset.id, label: `${preset.group === undefined ? "" : `${preset.group}: `}${preset.label ?? preset.id}` }))}
      onChange={id => { const preset = presets.find(entry => entry.id === id); if (preset !== undefined) onMeta(key === undefined ? { ...preset.values } : { ...preset.values, [key]: id }, `preset:${id}`); }} />}
    {visible.filter(field => field.group === undefined || !grouped.has(field.group)).map(field => <FieldRow key={field.key} field={field} meta={backed} schema={schema} onMeta={onMeta} />)}
    {childParamGroups(schema, undefined).filter(group => groupHasFields(schema, group.id, visible)).map(group => <GroupSection key={group.id} group={group} accent={accent} visible={visible} schema={schema} meta={backed} onMeta={onMeta} />)}
    {note === undefined || note.length === 0 ? null : <RuneLabel value={note} size={10} color={micro} />}
  </RuneView>;
}
