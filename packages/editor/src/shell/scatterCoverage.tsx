/** @jsxImportSource @jgengine/core/ui/jsx */
import { scatterFootprintArea } from "@jgengine/core/scatter/scatterCoverage";
import type { SceneKindCoverage, SceneKindObject } from "@jgengine/core/scene/sceneKinds";
import type { ParamField, ParamSchema, ParsedParams, WeightedParamEntry } from "@jgengine/core/generator/paramSchema";
import { useDebouncedCommit } from "@jgengine/core/ui/useDebouncedCommit.view";
import { RuneLabel, RuneView } from "@jgengine/core/ui/rune/primitives.view";

import type { MetaPatch } from "../SchemaInspector";
import { InspectorRange } from "./inspectorRange";
import { editorRuneTheme } from "./runeChrome";

const fmt = (n: number): string => Math.round(n).toLocaleString();

/**
 * The hoisted density slider: live-mirrored thumb + readout, debounced commit flushed on release
 * (#1372). Scatter/grass/city regen is heavy, so one write per pause instead of ~50 per drag.
 */
function CoverageDensitySlider({
  field,
  density,
  densityKey,
  onMeta,
}: {
  field: Extract<ParamField, { type: "range" }>;
  density: number;
  densityKey: string;
  onMeta: MetaPatch;
}) {
  const { value: local, onInput, flush } = useDebouncedCommit(density, (next) => onMeta({ [densityKey]: next }, `kind:${densityKey}`));
  return <InspectorRange label={field.label ?? field.key} value={local}
    min={field.min} max={field.max} step={field.step ?? ((field.max - field.min) / 100 || 1)}
    {...(field.unit === undefined ? {} : { unit: field.unit })} onChange={onInput} onCommit={flush} />;
}

/** One-line summary of a weighted "what fills it" palette: count + the leading item ids. */
function assetsSummary(entries: readonly WeightedParamEntry[] | undefined): string | null {
  if (entries === undefined || entries.length === 0) return null;
  const ids = entries.map((entry) => entry.item).filter((item) => item.length > 0);
  if (ids.length === 0) return null;
  const head = ids.slice(0, 4).join(", ");
  const rest = ids.length > 4 ? ` +${ids.length - 4}` : "";
  return `${ids.length} ${ids.length === 1 ? "type" : "types"} · ${head}${rest}`;
}

/**
 * The shared leading block for every scatterable kind (`grass_field` / `scatter` / `city`): one
 * consistent Area → Assets → Density gesture. Renders the footprint Area readout, a compact summary
 * of what fills it (the weighted palette, when the kind declares one), the single Density slider
 * hoisted out of the schema body, and the kind's budget clamp-and-warn `note`. The rest of the kind's
 * parameters render below via `SchemaInspector` (with the density key hidden). One module so grass,
 * scatter, and city never re-derive the "how much stuff grows here" affordance.
 * @internal — mounted by `InspectorPanel`'s `KindInspector` when a kind declares `coverage`.
 */
export function CoverageSection({
  schema,
  coverage,
  object,
  params,
  note,
  accent,
  onMeta,
}: {
  schema: ParamSchema;
  coverage: SceneKindCoverage;
  object: SceneKindObject;
  params: ParsedParams;
  note?: string;
  accent: string;
  onMeta: MetaPatch;
}) {
  const area = scatterFootprintArea(object);
  const densityField = schema.fields.find((field) => field.key === coverage.densityKey);
  const density = typeof params[coverage.densityKey] === "number" ? (params[coverage.densityKey] as number) : 0;
  const assets = coverage.assetsKey === undefined ? null : assetsSummary(params[coverage.assetsKey] as WeightedParamEntry[] | undefined);

  const { muted, cyan, ink } = editorRuneTheme.colors;
  return <RuneView gap={7} border={{ width: 1, color: `${accent}26` }} fill={`${accent}10`} radius={8} padding={9}>
    <RuneLabel value="Coverage" size={10} weight={600} color={accent} />
    <RuneView layout="row" justify="between" gap={5}>
      <RuneLabel value="Area" size={10} color={muted} />
      <RuneLabel value={area > 0 ? `${fmt(area)} m²` : "—"} size={11} color={cyan} />
    </RuneView>
    {assets === null ? null : <RuneView layout="row" justify="between" gap={5}>
      <RuneLabel value="Fills with" size={10} color={muted} shrink={false} />
      <RuneLabel value={assets} size={10} color={ink} align="right" grow={1} />
    </RuneView>}
    {densityField?.type !== "range" ? null :
      <CoverageDensitySlider field={densityField} density={density} densityKey={coverage.densityKey} onMeta={onMeta} />}
    {note === undefined || note.length === 0 ? null : <RuneLabel value={note} size={10} color={muted} />}
  </RuneView>;
}
