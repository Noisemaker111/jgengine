/** @jsxImportSource @jgengine/core/ui/jsx */
import type { CreatorPolicy } from "@jgengine/core/editor/creatorStorage";
import type { EditorEnvironment } from "@jgengine/core/editor/types";
import { SimulationInspector } from "./SimulationInspector";
import { useState, type ReactNode } from "@jgengine/core/ui/jsx";
import { renderToStaticMarkup } from "@jgengine/core/ui/jsx/markup";
import { RuneField, RuneGlyph, RuneLabel, RuneView } from "@jgengine/core/ui/rune/primitives.view";

import {
  editorParentOf,
  findEditorNote,
  findEditorPath,
  isEditorObjectLocked,
  type EditorSession,
  type EditorVolume,
} from "@jgengine/core/editor/index";
import { getSceneKind, isSceneKind, type SceneKindObject } from "@jgengine/core/scene/sceneKinds";
import { parseParams } from "@jgengine/core/generator/paramSchema";
import type { TriggerSourceKind } from "@jgengine/core/scene/authoredTriggers";
import type { AuthoredAnimationDiagnostic } from "@jgengine/core/world/authoredAnimation";
import { markerCatalogId } from "@jgengine/core/world/authoredObjects";
import { useGameContext } from "@jgengine/core/ui/provider.view";

import {
  canAuthorTrigger,
  clearMaterialAssignmentPatch,
  clearTriggerInstallPatch,
  defaultTriggerInstallPatch,
  hasAuthoredTrigger,
  kindOwnsTrigger,
  hasMaterialAssignment,
} from "./authoredComponentMeta";
import { SchemaInspector, type MetaPatch } from "./SchemaInspector";
import { RuneColorInput } from "./shell/RuneColorInput";
import { NestedSchemaSection } from "./NestedSchemaSection";
import { GeneratorVariants } from "./GeneratorVariants";
import { generatorForObject, placedGeneratorFor } from "@jgengine/core/scene/assetGenerator";
import { TriggerInspector } from "./TriggerInspector";
import { describeClipRoles, type EditorAssetEntry } from "./AssetBrowser";
import {
  animationMode,
  animationMetaPatch,
  LOCOMOTION_ROLES,
  ONE_SHOT_EVENTS,
  readAnimationSettingResult,
  setAnimationMode,
  setLocomotionClip,
  setLocomotionNumber,
  setOneShotClip,
  setPlaybackBoolean,
  setPlaybackClip,
  setPlaybackNumber,
  setPlaybackClock,
  setAutomaticRoles,
  type AnimationMode,
  type AnimationSetting,
} from "./modelAnimationAuthoring";
import { listParentCandidates } from "./parentCandidates";
import type { EditorHostApi } from "./session";
import type { EditorUiStore } from "./uiStore";
import { TERRAIN_PAINT_PRESETS } from "@jgengine/core/terrain/terrainPaint";
import { shallowArrayEqual, useStoreSelector } from "./useStoreSelector";
import { Icon, kindIcon, type IconName } from "./shell/icons";
import { CoverageSection } from "./shell/scatterCoverage";
import type { InspectorTab } from "./shell/layoutStore";
import { EditorRuneButton, editorRuneTheme } from "./shell/runeChrome";
import { RuneBooleanField, RuneNumberField as AxisNumberField, RuneSelectField, RuneTextField } from "./shell/runeFields";

const { ink, muted, cyan, amber, rose, line } = editorRuneTheme.colors;
const panelStyle = { radius: 6, border: { width: 1, color: line }, fill: "#ffffff05" };
const fieldStyle = { height: 26, padding: 5, size: 11, color: ink, fill: "#0000004d", border: { width: 1, color: line }, radius: 5 };
const tabHeight = 34;

function InspectorGlyph({ icon, color = cyan, size = 16 }: { icon: IconName; color?: string; size?: number }) {
  return <RuneGlyph artwork={renderToStaticMarkup(<Icon name={icon} size={16} transform="scale(1.5)" />)} color={color} size={size} shrink={false} />;
}

function EmptyState({ icon, title, description }: { icon: IconName; title: string; description: string }) {
  return <RuneView items="center" gap={8} padding={18}>
    <InspectorGlyph icon={icon} color={muted} size={20} />
    <RuneLabel value={title} size={12} weight={600} color={ink} />
    <RuneLabel value={description} size={11} color={muted} width={{ fraction: 1 }} align="center" />
  </RuneView>;
}

function FieldRow({ label, title, children }: { label: string; title?: string; children: ReactNode }) {
  return <RuneView layout="row" items="center" gap={6}>
    <RuneLabel value={label} width={58} size={10} color={muted} shrink={false}
      {...(title === undefined ? {} : { tooltip: title })} />
    <RuneView layout="row" items="center" grow={1} gap={3} minWidth={0}>{children}</RuneView>
  </RuneView>;
}

function SectionAction({ label, onClick, active, children }: {
  label: string; onClick: () => void; active?: boolean; children: string;
}) {
  return <EditorRuneButton label={children} accessibleLabel={label} tooltip={label} run={onClick}
    height={24} size={10} padding={[0, 5, 0, 5]} {...(active === undefined ? {} : { active })} />;
}

/** Builds the resolver-facing view of a document object for a registered scene kind's inspector. */
function markerObject(marker: { id: string; kind: string; position: { x: number; y: number; z: number }; rotationY?: number; meta?: Record<string, unknown> }): SceneKindObject {
  return { id: marker.id, kind: marker.kind, position: marker.position, ...(marker.rotationY === undefined ? {} : { rotationY: marker.rotationY }), ...(marker.meta === undefined ? {} : { meta: marker.meta }) };
}

function volumeObject(volume: EditorVolume): SceneKindObject {
  return {
    id: volume.id,
    kind: volume.kind,
    center: volume.center,
    ...(volume.halfExtents === undefined ? {} : { halfExtents: volume.halfExtents }),
    ...(volume.radius === undefined ? {} : { radius: volume.radius }),
    ...(volume.meta === undefined ? {} : { meta: volume.meta }),
  };
}

function pathObject(path: NonNullable<ReturnType<typeof findEditorPath>>): SceneKindObject {
  return { id: path.id, kind: path.kind, points: path.points.map((point) => ({ x: point.x, y: point.y, z: point.z })), ...(path.meta === undefined ? {} : { meta: path.meta }) };
}

/** Auto-generated inspector for a registered scene kind's params (schema-driven, no per-kind JSX). */
function KindInspector({ object, meta, onMeta, environment }: { object: SceneKindObject; meta: Record<string, unknown> | undefined; onMeta: MetaPatch; environment: EditorEnvironment | undefined }) {
  const definition = getSceneKind(object.kind);
  if (definition === undefined) return null;
  const params = parseParams(definition.schema, object.meta);
  const note = definition.note?.(object, params);
  const coverage = definition.coverage;
  const accent = definition.accent ?? "#34d399";
  return (
    <RuneView gap={7}>
      {coverage !== undefined ? (
        <CoverageSection
          schema={definition.schema}
          coverage={coverage}
          object={object}
          params={params}
          accent={accent}
          onMeta={onMeta}
          {...(note === undefined ? {} : { note })}
        />
      ) : null}
      <SchemaInspector
        schema={definition.schema}
        label={definition.label}
        meta={meta}
        onMeta={onMeta}
        {...(definition.accent === undefined ? {} : { accent: definition.accent })}
        {...(coverage === undefined && note !== undefined ? { note } : {})}
        {...(coverage === undefined ? {} : { hideKeys: [coverage.densityKey] })}
      />
      {(definition.nested ?? []).map((nested) => {
        const authored = meta?.[nested.key];
        return (
          <NestedSchemaSection
            key={nested.key}
            schema={nested.schema}
            label={nested.label}
            accent={accent}
            note="Overrides the scene's world setting (Lighting) for this object."
            authored={typeof authored === "object" && authored !== null && !Array.isArray(authored) ? (authored as Record<string, unknown>) : undefined}
            effective={nested.effective(object, environment)}
            onChange={(next, coalesce) => onMeta({ [nested.key]: next }, `${nested.key}:${coalesce}`)}
          />
        );
      })}
    </RuneView>
  );
}

/** Auto-generated inspector for a placed generator asset's params (building/bookcase/…). */
function GeneratorInspector({ meta, onMeta }: { meta: Record<string, unknown> | undefined; onMeta: MetaPatch }) {
  const generator = placedGeneratorFor(meta);
  if (generator === undefined) return null;
  return <SchemaInspector schema={generator.schema} label={`${generator.label} (generator)`} accent="#a78bfa" meta={meta} onMeta={onMeta} />;
}

/** The variant grid for an object whose kind or asset names a generator; nothing otherwise. */
function VariantsSection({
  api,
  id,
  kind,
  meta,
  placeOffset,
  sections,
}: {
  api: EditorHostApi | undefined;
  id: string;
  kind: string;
  meta: Record<string, unknown> | undefined;
  placeOffset: number;
  sections: SectionState;
}) {
  const definition = generatorForObject(kind, meta);
  if (api === undefined || definition === undefined) return null;
  return (
    <Section id="variants" title={`${definition.label} variants`} icon="cube" sections={sections}>
      <GeneratorVariants api={api} id={id} definition={definition} meta={meta} placeOffset={placeOffset} accent={getSceneKind(kind)?.accent} />
    </Section>
  );
}

/**
 * Tags an object as a gameplay spot with a clearance radius: scatter keeps foliage off it and the
 * runtime ground flattens under it (via `clearanceZonesFrom` → `environment({ clearings })`). 0 = untagged.
 */
function ClearanceField({
  meta,
  onMeta,
}: {
  meta: Record<string, unknown> | undefined;
  onMeta: (patch: Record<string, unknown>, coalesce: string) => void;
}) {
  const value = typeof meta?.["clearance"] === "number" ? (meta["clearance"] as number) : 0;
  return (
    <FieldRow label="Clearance" title="Radius (m) foliage stays clear of and terrain flattens under; 0 = no clearance">
      <AxisNumberField label="m" step={0.5} value={value} onCommit={(next) => onMeta({ clearance: Math.max(0, next) }, "clearance")} />
    </FieldRow>
  );
}

/** Inspector row to parent the selected object under another (excludes itself and its descendants). */
function ParentField({ session, id }: { session: EditorSession; id: string }) {
  const document = session.getState().document;
  const current = editorParentOf(document, id) ?? "";
  const candidates = listParentCandidates(document, [id]);
  return <RuneSelectField label="Parent" value={current}
    options={[{ value: "", label: "— none (root) —" }, ...candidates.map(entry => ({ value: entry.id, label: entry.label }))]}
    onChange={value => session.dispatch({ type: "setParent", ids: [id], parentId: value === "" ? null : value })} />;
}

function KindColorFields({
  kind,
  color,
  onKind,
  onColor,
}: {
  kind: string;
  color: string | undefined;
  onKind: (kind: string) => void;
  onColor: (color: string | undefined) => void;
}) {
  return <RuneView gap={7}>
    <RuneTextField label="Kind" value={kind} onChange={value => { if (value.trim() !== "") onKind(value.trim()); }} />
    <FieldRow label="Color">
      <RuneColorInput label="Display color" value={color} fallback="#ffffff" onChange={onColor} />
      {color === undefined ? <RuneLabel value="kind default" size={10} color={muted} /> :
        <SectionAction label="Reset to kind default color" onClick={() => onColor(undefined)}>reset</SectionAction>}
    </FieldRow>
  </RuneView>;
}

function ObjectHeader({
  kind,
  id,
  label,
  placeholder,
  locked,
  onLabel,
}: {
  kind: string;
  id: string;
  label: string;
  placeholder: string;
  locked: boolean;
  onLabel?: (value: string) => void;
}) {
  return <RuneView layout="row" items="center" gap={8}>
    <RuneView {...panelStyle} width={34} height={34} items="center" justify="center" shrink={false}>
      <InspectorGlyph icon={kindIcon(kind)} />
    </RuneView>
    <RuneView grow={1} minWidth={0} gap={3}>
      {onLabel === undefined ? <RuneLabel value={label || placeholder} color={cyan} size={12} weight={600} /> :
        <RuneField {...fieldStyle} label="Object name" value={label} placeholder={placeholder} onChange={onLabel} />}
      <RuneView layout="row" items="center" gap={4}>
        <RuneLabel value={`${kind} · ${id}`} color={muted} size={10} grow={1} />
        {locked ? <RuneGlyph artwork={renderToStaticMarkup(<Icon name="lock" size={16} transform="scale(1.5)" />)}
          color={amber} size={10} label="Locked via collection" shrink={false} /> : null}
      </RuneView>
    </RuneView>
  </RuneView>;
}

interface SectionState {
  collapsed: Record<string, boolean>;
  toggle: (id: string) => void;
}

/**
 * Add/remove bar for optional authored components (trigger, material). Only offers real
 * data-model seams — no invented component system.
 */
function ComponentAddBar({
  target,
  meta,
  onMeta,
  api,
  selectionIds,
}: {
  target: TriggerSourceKind;
  meta: Record<string, unknown> | undefined;
  onMeta: (patch: Record<string, unknown>, coalesce: string) => void;
  api?: EditorHostApi | undefined;
  selectionIds: readonly string[];
}) {
  const offerTrigger = canAuthorTrigger(target) && !hasAuthoredTrigger(meta);
  const offerMaterial = api !== undefined && selectionIds.length > 0 && !hasMaterialAssignment(meta);
  if (!offerTrigger && !offerMaterial) return null;
  return <RuneView {...panelStyle} gap={5} padding={8}>
    <RuneLabel value="Add component" color={muted} size={10} weight={600} />
    {offerTrigger ? <EditorRuneButton label="+ Trigger" color={amber} run={() => {
      const patch = defaultTriggerInstallPatch(target, meta);
      if (patch !== null) onMeta(patch, "component:add-trigger");
    }} /> : null}
    {offerMaterial ? <RuneSelectField label="Material" value="+ Material…"
      options={TERRAIN_PAINT_PRESETS.map(material => ({ value: material.id, label: material.label }))}
      onChange={materialId => api.handle({ method: "assign_material", ids: [...selectionIds], materialId })} /> : null}
  </RuneView>;
}

/** A labeled clip dropdown (never free-text) for a role/event; "— none —" clears the binding. */
function ClipSelectRow({
  label,
  clips,
  value,
  onChange,
}: {
  label: string;
  clips: readonly string[];
  value: string | null;
  onChange: (clip: string | null) => void;
}) {
  const options = [{ value: "", label: "— none —" }, ...clips.map(clip => ({ value: clip, label: clip }))];
  if (value !== null && !clips.includes(value)) options.push({ value, label: `${value} (missing)` });
  return <RuneSelectField label={label} value={value ?? ""} options={options}
    onChange={clip => onChange(clip === "" ? null : clip)} />;
}

function OneShotClipSelect({ event, clips, selected, onChange }: {
  event: string; clips: readonly string[]; selected: readonly string[]; onChange: (clips: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const available = [...clips, ...selected.filter(clip => !clips.includes(clip))];
  return <RuneView gap={3}>
    <EditorRuneButton label={`${event} · ${selected.length === 0 ? "none" : `${selected.length} selected`} ${open ? "▴" : "▾"}`}
      accessibleLabel={`${event} clip variants`} run={() => setOpen(!open)} />
    {open ? <RuneView gap={2}>
      {available.map(clip => <EditorRuneButton key={clip} label={clips.includes(clip) ? clip : `${clip} (missing)`}
        active={selected.includes(clip)} run={() => onChange(available.filter(candidate =>
          candidate === clip ? !selected.includes(clip) : selected.includes(candidate)))} />)}
      <EditorRuneButton label="Clear selection" disabled={selected.length === 0} run={() => onChange([])} />
    </RuneView> : null}
  </RuneView>;
}

const ANIMATION_MODE_HINT: Record<AnimationMode, string> = {
  default: "Inherits the catalog default: a rigged asset auto-animates from its clip roles.",
  auto: "Forces derivation of idle/walk/run + hit/death/attack from this rig's clip names.",
  none: "Renders the bind pose — no clip playback.",
  custom: "Author explicit playback or role bindings below; states and graphs take priority over a single clip.",
};

/**
 * Inspector section authoring a placement's `ModelConfig.animation` for a rigged catalog asset.
 * Persists to `marker.meta.animation` through the passed `onChange` (an undoable `setMarker` dispatch).
 * All clip picks are dropdowns over the asset's real clip list — never free-text.
 */
function ModelAnimationSection({
  clips,
  setting,
  diagnostics,
  onChange,
}: {
  clips: readonly string[];
  setting: AnimationSetting | undefined;
  diagnostics: readonly AuthoredAnimationDiagnostic[];
  onChange: (next: AnimationSetting | undefined) => void;
}) {
  const mode = animationMode(setting);
  const config = mode === "custom" && typeof setting === "object" ? setting : null;
  if (diagnostics.length > 0) return <RuneView gap={6}>
    <RuneLabel value="The saved animation override is invalid. Playback edits are unavailable until it is repaired or replaced."
      label="Animation diagnostics" role="alert" color={amber} size={11} />
    {diagnostics.map(entry => <RuneView key={`${entry.path}:${entry.message}`} gap={2}>
      <RuneLabel value={`${entry.path}: ${entry.message}`} color={amber} size={10} />
      <RuneLabel value={entry.repair} color={muted} size={10} />
    </RuneView>)}
    <RuneSelectField label="Replace" value="Choose a replacement" options={[
      { value: "default", label: "Remove override (inherit catalog)" },
      { value: "auto", label: "Replace with Auto" },
      { value: "none", label: "Replace with None (bind pose)" },
      ...(clips.length === 0 ? [] : [{ value: "custom", label: "Replace with Custom" }]),
    ]} onChange={value => onChange(setAnimationMode(undefined, value as AnimationMode, clips))} />
    <RuneLabel value="Replacement discards the invalid override and can be undone. Raw metadata remains available below." color={muted} size={10} />
  </RuneView>;
  return (
    <RuneView gap={8}>
      <RuneLabel value={`${clips.length} clips · ${describeClipRoles(clips)}`} size={10} color={muted} />
      <RuneSelectField label="Mode" value={mode} options={[
        { value: "default", label: "Default (catalog)" },
        { value: "auto", label: "Auto (derive)" },
        { value: "none", label: "None (bind pose)" },
        { value: "custom", label: "Custom" },
      ]} onChange={value => onChange(setAnimationMode(setting, value as AnimationMode, clips))} />
      {config === null ? (
        <RuneLabel value={ANIMATION_MODE_HINT[mode]} color={muted} size={10} />
      ) : (
        <>
          <RuneView {...panelStyle} gap={5} padding={7}>
            <RuneLabel value="Playback" color={muted} size={10} weight={600} />
            <RuneSelectField label="Clock" value={config.clock ?? "real"} options={[
              { value: "real", label: "Real time (default)" }, { value: "game", label: "Game time" },
            ]} onChange={value => onChange(setPlaybackClock(setting, value as "real" | "game"))} />
            <RuneBooleanField label="Derive roles" value={config.auto === true} onChange={value => onChange(setAutomaticRoles(setting, value))} />
            <ClipSelectRow
              label="Single clip"
              clips={clips}
              value={config.clip ?? null}
              onChange={(clip) => onChange(setPlaybackClip(setting, clip))}
            />
            <RuneLabel value="Picking a single clip replaces derived roles, locomotion states and a stored graph." size={10} color={muted} />
            <FieldRow label="Rate" title="Playback multiplier; zero holds playback.">
              <AxisNumberField label="rate" step={0.1} value={config.timeScale ?? 1} onCommit={(value) => onChange(setPlaybackNumber(setting, "timeScale", value))} />
            </FieldRow>
            <RuneBooleanField label="Hold pose" value={config.paused === true} onChange={value => onChange(setPlaybackBoolean(setting, "paused", value))} />
            {config.states === undefined && config.graph === undefined ? (
              <>
                <FieldRow label="Time" title="Start or hold the selected clip at this time in seconds.">
                  <AxisNumberField label="time" step={0.05} value={config.time ?? 0} onCommit={(value) => onChange(setPlaybackNumber(setting, "time", value))} />
                </FieldRow>
                <RuneBooleanField label="Loop" value={config.loop !== false} onChange={value => onChange(setPlaybackBoolean(setting, "loop", value))} />
              </>
            ) : null}
          </RuneView>
          <RuneView {...panelStyle} gap={5} padding={7}>
            <RuneLabel value="Locomotion states" size={10} color={muted} weight={600} />
            {config.graph === undefined && config.states !== undefined && (config.states.idle === undefined || config.states.idle.trim().length === 0) ? (
              <RuneLabel role="status" value="Choose an idle clip to enable locomotion. An explicitly selected single clip remains active until then." size={10} color={amber} />
            ) : null}
            {config.graph === undefined && config.states?.idle !== undefined && config.states.idle.trim().length > 0 && (config.states.walk === undefined || config.states.walk.trim().length === 0) ? (
              <RuneLabel role="status" value="Walk is unset: idle continues while moving. Pick a walk clip to animate movement." size={10} color={amber} />
            ) : null}
            {LOCOMOTION_ROLES.map((role) => (
              <ClipSelectRow
                key={role}
                label={role}
                clips={clips}
                value={config.states?.[role] ?? null}
                onChange={(clip) => onChange(setLocomotionClip(setting, role, clip, clips))}
              />
            ))}
            <FieldRow label="walkSpeed" title="Speed (u/s) above which the entity counts as moving (walk).">
              <AxisNumberField
                label="u/s"
                step={0.1}
                value={config.states?.walkSpeed ?? 0.5}
                onCommit={(value) => onChange(setLocomotionNumber(setting, "walkSpeed", Math.max(0, value), clips))}
              />
            </FieldRow>
            <FieldRow label="runSpeed" title="Speed above which the run clip plays (when a run clip is set).">
              <AxisNumberField
                label="u/s"
                step={0.5}
                value={config.states?.runSpeed ?? 6}
                onCommit={(value) => onChange(setLocomotionNumber(setting, "runSpeed", Math.max(0, value), clips))}
              />
            </FieldRow>
            <FieldRow label="fadeSec" title="Crossfade duration (s) when the locomotion state changes.">
              <AxisNumberField
                label="s"
                step={0.05}
                value={config.states?.fadeSec ?? 0.2}
                onCommit={(value) => onChange(setLocomotionNumber(setting, "fadeSec", Math.max(0, value), clips))}
              />
            </FieldRow>
          </RuneView>
          <RuneView {...panelStyle} gap={5} padding={7}>
            <RuneLabel value="One-shot events" size={10} color={muted} weight={600} />
            <RuneLabel value="hit / death auto-fire on damage/death; others via playEntityAnimation." size={10} color={muted} />
            {ONE_SHOT_EVENTS.map(event => {
              const current = config.oneShots?.[event];
              return <OneShotClipSelect key={event} event={event} clips={clips}
                selected={typeof current === "string" ? [current] : current ?? []}
                onChange={selected => onChange(setOneShotClip(setting, event, selected))} />;
            })}
          </RuneView>
        </>
      )}
    </RuneView>
  );
}

function Section({
  id,
  title,
  icon,
  sections,
  children,
  trailing,
}: {
  id: string;
  title: string;
  icon?: IconName;
  sections: SectionState;
  children: ReactNode;
  trailing?: ReactNode;
}) {
  const open = sections.collapsed[id] !== true;
  return <RuneView {...panelStyle} gap={3}>
    <RuneView layout="row" items="center" gap={3} padding={[2, 5, 2, 5]}>
      <EditorRuneButton label={title} accessibleLabel={`${open ? "Collapse" : "Expand"} ${title}`}
        run={() => sections.toggle(id)} justify="start" grow={1} minWidth={0} height={27}
        icon={open ? "chevronDown" : "chevronRight"} iconSize={11}>
        {icon === undefined ? null : <InspectorGlyph icon={icon} color={muted} size={13} />}
      </EditorRuneButton>
      {trailing}
    </RuneView>
    {open ? <RuneView border={{ width: 1, color: "#ffffff09" }} padding={8} gap={5}>{children}</RuneView> : null}
  </RuneView>;
}

/** Materials tab: assign the terrain material palette to the current selection over the real RPC. */
function MaterialsTab({
  api,
  selection,
  meta,
}: {
  api: EditorHostApi | undefined;
  selection: readonly string[];
  meta: Record<string, unknown> | undefined;
}) {
  const current = typeof meta?.["materialId"] === "string" ? (meta["materialId"] as string) : null;
  if (selection.length === 0) {
    return (
      <EmptyState
        icon="sphere"
        title="No selection"
        description="Select an object to view or assign its material. Chips can also be dragged onto hierarchy rows or the viewport."
      />
    );
  }
  return <RuneView gap={8} padding={9}>
    <RuneLabel value="Assigned material" size={10} color={muted} />
    <RuneView {...panelStyle} layout="row" items="center" gap={6} padding={7}>
      {current === null ? null : <RuneView width={13} height={13} radius={6}
        fill={TERRAIN_PAINT_PRESETS.find(material => material.id === current)?.color ?? "#888888"} />}
      <RuneLabel value={current ?? "none — kind default appearance"} size={11} color={current === null ? muted : ink} />
    </RuneView>
    <RuneLabel value="Palette" size={10} color={muted} />
    <RuneView layout="grid" columns={2} gap={4}>
      {TERRAIN_PAINT_PRESETS.map(material => (
        <EditorRuneButton key={material.id} disabled={api === undefined} active={current === material.id}
          accessibleLabel={`Assign ${material.label} to selection`} justify="start" size={10} height={27}
          run={() => api?.handle({ method: "assign_material", ids: [...selection], materialId: material.id })}>
          <RuneView width={10} height={10} radius={5} fill={material.color} shrink={false} />
          <RuneLabel value={material.label} size={10} />
        </EditorRuneButton>
      ))}
    </RuneView>
  </RuneView>;
}

/**
 * The right-hand inspector as an isolated, selector-subscribed panel: tabbed (Inspector /
 * Components / Materials), with collapsible component cards over the live selected object.
 * Reads only the document + selection slices (via `useStoreSelector`) and the ui store's
 * `pathPoint` slice, so UI-only churn never rerenders it on `EditorChrome`'s render tick.
 * @internal — mounted by `EditorChrome` inside the right dock.
 */
export function InspectorPanel({
  session,
  ui,
  onClose,
  api,
  assets,
  tab,
  onSelectTab,
  collapsed,
  onToggleSection,
  creatorPolicy,
  width,
  height,
}: {
  session: EditorSession;
  ui: EditorUiStore;
  width?: number;
  height?: number;
  creatorPolicy?: CreatorPolicy | undefined;
  onClose?: () => void;
  /** Host API for RPC-backed actions (material assignment, camera). */
  api?: EditorHostApi;
  /** Live browser asset list, used to resolve a placed marker's rig clips for animation authoring. */
  assets?: readonly EditorAssetEntry[];
  /** Controlled active tab; omit for local state. */
  tab?: InspectorTab;
  onSelectTab?: (tab: InspectorTab) => void;
  /** Controlled section collapse state (persisted by the shell layout store). */
  collapsed?: Record<string, boolean>;
  onToggleSection?: (id: string) => void;
}) {
  const document = useStoreSelector(session, (state) => state.document);
  const selection = useStoreSelector(session, (state) => state.selection, shallowArrayEqual);
  const pathPoint = useStoreSelector(ui, (state) => state.pathPoint);
  const ctx = useGameContext();
  const [localTab, setLocalTab] = useState<InspectorTab>("inspector");
  const [localCollapsed, setLocalCollapsed] = useState<Record<string, boolean>>({});
  const [linkedExtents, setLinkedExtents] = useState(false);

  const activeTab = tab ?? localTab;
  const selectTab = onSelectTab ?? setLocalTab;
  const sections: SectionState = {
    collapsed: collapsed ?? localCollapsed,
    toggle:
      onToggleSection ??
      ((id: string) => setLocalCollapsed((previous) => ({ ...previous, [id]: !(previous[id] === true) }))),
  };

  const selectedId = selection[0];
  const selectedMarker = document.markers.find((marker) => marker.id === selectedId);
  const selectedVolume = document.volumes.find((volume) => volume.id === selectedId);
  const selectedPath = selectedId === undefined ? undefined : findEditorPath(document, selectedId);
  const selectedNote = selectedId === undefined ? undefined : findEditorNote(document, selectedId);
  const documentMiss =
    selectedId !== undefined &&
    selectedMarker === undefined &&
    selectedVolume === undefined &&
    selectedPath === undefined &&
    selectedNote === undefined;
  const liveEntity = documentMiss ? ctx.scene.entity.get(selectedId) : null;
  const liveObject = documentMiss && liveEntity === null ? ctx.scene.object.get(selectedId) : null;

  const selectedMeta = selectedMarker?.meta ?? selectedVolume?.meta ?? selectedPath?.meta;

  let body: ReactNode = null;

  if (activeTab === "materials") {
    body = <MaterialsTab api={api} selection={selection} meta={selectedMeta} />;
  } else if (selection.length > 1) {
    const positions = selection
      .map((id) => {
        const marker = document.markers.find((entry) => entry.id === id);
        if (marker !== undefined) return { id, position: marker.position };
        const volume = document.volumes.find((entry) => entry.id === id);
        if (volume !== undefined) return { id, position: volume.center };
        const note = document.annotations.find((entry) => entry.id === id);
        if (note !== undefined) return { id, position: note.position };
        return null;
      })
      .filter((entry): entry is { id: string; position: { x: number; y: number; z: number } } => entry !== null);

    const axisValues = (axis: "x" | "y" | "z") => {
      if (positions.length === 0) return { value: 0, mixed: true };
      const first = positions[0]!.position[axis];
      const mixed = positions.some((entry) => entry.position[axis] !== first);
      return { value: first, mixed };
    };
    const commitAxis = (axis: "x" | "y" | "z", value: number) => {
      for (const entry of positions) {
        session.dispatch(
          {
            type: "setTransform",
            id: entry.id,
            position: { ...entry.position, [axis]: value },
          },
          { coalesce: `multi-pos:${axis}:${entry.id}` },
        );
      }
    };

    body = (
      <RuneView gap={8}>
        <RuneView layout="row" items="center" gap={7}>
          <InspectorGlyph icon="layers" />
          <RuneView grow={1} minWidth={0} gap={3}>
            <RuneLabel value={`${selection.length} objects selected`} size={12} weight={600} color={ink} />
            <RuneLabel value="Shared fields show “—” when mixed; writing applies to every selected object." size={10} color={muted} />
          </RuneView>
        </RuneView>
        <RuneView scroll height={Math.min(112, selection.length * 15 + 10)} {...panelStyle} gap={2} padding={5}>
          {selection.map(id => <RuneLabel key={id} value={id} size={10} color={muted} />)}
        </RuneView>
        {positions.length > 0 ? (
          <RuneView {...panelStyle} gap={5} padding={7}>
            <RuneLabel value="Position" size={10} color={muted} weight={600} />
            <FieldRow label="Position">
              {(["x", "y", "z"] as const).map((axis) => {
                const { value, mixed } = axisValues(axis);
                return (
                  <AxisNumberField
                    key={axis}
                    axis={axis}
                    label={axis}
                    step={0.5}
                    value={value}
                    mixed={mixed}
                    onCommit={(next) => commitAxis(axis, next)}
                  />
                );
              })}
            </FieldRow>
          </RuneView>
        ) : null}
        <RuneView layout="row" gap={5}>
          <EditorRuneButton label="Duplicate" grow={1} run={() => session.dispatch({ type: "duplicate", ids: selection })} />
          <EditorRuneButton label="Delete all" grow={1} color={rose} run={() => session.dispatch({ type: "removeMany", ids: selection })} />
        </RuneView>
      </RuneView>
    );
  } else if (selectedMarker !== undefined) {
    const marker = selectedMarker;
    const onMeta = (patch: Record<string, unknown>, coalesce: string) =>
      session.dispatch({ type: "setMarker", id: marker.id, patch: { meta: { ...marker.meta, ...patch } } }, { coalesce: `${coalesce}:${marker.id}` });
    // Rig clips for animation authoring: this placement's catalog asset must carry animation clips.
    const markerCatalog = markerCatalogId(marker);
    const markerRigAsset = markerCatalog === null ? undefined : assets?.find((entry) => entry.id === markerCatalog);
    const markerRigClips =
      markerRigAsset?.clips !== undefined && markerRigAsset.clips.length > 0 ? markerRigAsset.clips : null;
    const animation = readAnimationSettingResult(document, marker.id);
    const hasTrigger = hasAuthoredTrigger(marker.meta) && !kindOwnsTrigger(marker.kind);
    const hasMaterial = hasMaterialAssignment(marker.meta);
    const hasGenerator = placedGeneratorFor(marker.meta) !== undefined;
    const hasKindParams = isSceneKind(marker.kind);
    const componentCards = (
      <>
        <ComponentAddBar
          target="marker"
          meta={marker.meta}
          onMeta={onMeta}
          api={api}
          selectionIds={[marker.id]}
        />
        {hasKindParams ? (
          <Section id="kindParams" title="Kind parameters" icon="settings" sections={sections}>
            <KindInspector object={markerObject(marker)} meta={marker.meta} onMeta={onMeta} environment={document.environment} />
          </Section>
        ) : null}
        {hasTrigger ? (
          <Section
            id="trigger"
            title="Trigger"
            icon="target"
            sections={sections}
            trailing={
              <SectionAction label="Remove trigger component" onClick={() => onMeta(clearTriggerInstallPatch(), "component:remove-trigger")}>
                remove
              </SectionAction>
            }
          >
            <TriggerInspector target="marker" meta={marker.meta} onMeta={onMeta} />
          </Section>
        ) : null}
        {hasMaterial ? (
          <Section
            id="material"
            title="Material"
            icon="sphere"
            sections={sections}
            trailing={
              <SectionAction label="Remove material assignment" onClick={() => onMeta(clearMaterialAssignmentPatch(), "component:remove-material")}>
                remove
              </SectionAction>
            }
          >
            <RuneLabel value={`materialId: ${String(marker.meta?.["materialId"])}`} mono size={11} color={ink} />
          </Section>
        ) : null}
        {hasGenerator ? (
          <Section id="generator" title="Generator" icon="cube" sections={sections}>
            <GeneratorInspector meta={marker.meta} onMeta={onMeta} />
          </Section>
        ) : null}
        <VariantsSection api={api} id={marker.id} kind={marker.kind} meta={marker.meta} placeOffset={3} sections={sections} />
        {!hasKindParams && !hasTrigger && !hasMaterial && !hasGenerator && !canAuthorTrigger("marker") ? (
          <EmptyState
            icon="settings"
            title="No components"
            description="This marker has no optional components. Games that register trigger actions enable Add trigger here."
          />
        ) : null}
      </>
    );
    body = (
      <RuneView gap={7}>
        <ObjectHeader
          kind={marker.kind}
          id={marker.id}
          label={marker.label ?? ""}
          placeholder={marker.id}
          locked={isEditorObjectLocked(document, marker.id)}
          onLabel={(value) => session.dispatch({ type: "setMarker", id: marker.id, patch: { label: value } }, { coalesce: `label:${marker.id}` })}
        />
        {activeTab === "inspector" ? (
          <>
            <Section
              id="transform"
              title="Transform"
              icon="move"
              sections={sections}
              trailing={
                <SectionAction
                  label="Reset position to origin"
                  onClick={() => session.dispatch({ type: "setTransform", id: marker.id, position: { x: 0, y: 0, z: 0 } })}
                >
                  reset
                </SectionAction>
              }
            >
              <RuneView gap={5}>
                <FieldRow label="Position">
                  {(["x", "y", "z"] as const).map((axis) => (
                    <AxisNumberField
                      key={axis}
                      axis={axis}
                      label={axis}
                      step={0.5}
                      value={marker.position[axis]}
                      onCommit={(value) =>
                        session.dispatch(
                          { type: "setTransform", id: marker.id, position: { ...marker.position, [axis]: value } },
                          { coalesce: `pos:${axis}:${marker.id}` },
                        )
                      }
                    />
                  ))}
                </FieldRow>
                <FieldRow label="Rotation">
                  <AxisNumberField
                    axis="y"
                    label="y°"
                    step={5}
                    precision={1}
                    value={Math.round((((marker.rotationY ?? 0) * 180) / Math.PI) * 10) / 10}
                    onCommit={(value) =>
                      session.dispatch(
                        { type: "setTransform", id: marker.id, rotationY: (value * Math.PI) / 180 },
                        { coalesce: `rot:${marker.id}` },
                      )
                    }
                  />
                </FieldRow>
              </RuneView>
            </Section>
            <Section id="appearance" title="Appearance" icon="sphere" sections={sections}>
              <KindColorFields
                kind={marker.kind}
                color={marker.color}
                onKind={(kind) => session.dispatch({ type: "setMarker", id: marker.id, patch: { kind } }, { coalesce: `kind:${marker.id}` })}
                onColor={(color) => session.dispatch({ type: "setMarker", id: marker.id, patch: { color } }, { coalesce: `color:${marker.id}` })}
              />
            </Section>
            <Section id="placement" title="Placement" icon="pin" sections={sections}>
              <RuneView gap={7}>
                <ClearanceField meta={marker.meta} onMeta={onMeta} />
                <ParentField session={session} id={marker.id} />
              </RuneView>
            </Section>
            {markerRigClips !== null || typeof animation.setting === "object" || animation.diagnostics.length > 0 ? (
              <Section id="modelAnimation" title="Animation" icon="film" sections={sections}>
                <ModelAnimationSection
                  clips={markerRigClips ?? []}
                  setting={animation.setting}
                  diagnostics={animation.diagnostics}
                  onChange={(next) => onMeta(animationMetaPatch(next) as Record<string, unknown>, "animation")}
                />
              </Section>
            ) : null}
            {marker.meta !== undefined ? (
              <Section id="meta" title="Raw metadata" icon="script" sections={sections}>
                <RuneView scroll height={Math.min(192, JSON.stringify(marker.meta, null, 2).split("\n").length * 14 + 14)}
                  padding={7} fill="#00000066" radius={4}>
                  <RuneLabel value={JSON.stringify(marker.meta, null, 2)} mono size={10} color={ink} />
                </RuneView>
              </Section>
            ) : null}
          </>
        ) : (
          componentCards
        )}
      </RuneView>
    );
  } else if (selectedVolume !== undefined) {
    const volume = selectedVolume;
    const onMeta = (patch: Record<string, unknown>, coalesce: string) =>
      session.dispatch({ type: "setVolume", id: volume.id, patch: { meta: { ...volume.meta, ...patch } } }, { coalesce: `${coalesce}:${volume.id}` });
    const setExtent = (axis: "x" | "y" | "z", value: number) => {
      const current = { x: volume.halfExtents?.x ?? 5, y: volume.halfExtents?.y ?? 5, z: volume.halfExtents?.z ?? 5 };
      const next = linkedExtents
        ? { x: Math.max(0.5, value), y: Math.max(0.5, value), z: Math.max(0.5, value) }
        : { ...current, [axis]: Math.max(0.5, value) };
      session.dispatch({ type: "setVolume", id: volume.id, patch: { halfExtents: next } }, { coalesce: `he:${linkedExtents ? "all" : axis}:${volume.id}` });
    };
    const hasTrigger = hasAuthoredTrigger(volume.meta) && !kindOwnsTrigger(volume.kind);
    const hasMaterial = hasMaterialAssignment(volume.meta);
    const hasKindParams = isSceneKind(volume.kind);
    const componentCards = (
      <>
        <ComponentAddBar
          target="volume"
          meta={volume.meta}
          onMeta={onMeta}
          api={api}
          selectionIds={[volume.id]}
        />
        {hasKindParams ? (
          <Section id="kindParams" title="Kind parameters" icon="settings" sections={sections}>
            <KindInspector object={volumeObject(volume)} meta={volume.meta} onMeta={onMeta} environment={document.environment} />
          </Section>
        ) : null}
        <VariantsSection
          api={api}
          id={volume.id}
          kind={volume.kind}
          meta={volume.meta}
          placeOffset={(volume.halfExtents?.x ?? volume.radius ?? 5) * 2 + 1}
          sections={sections}
        />
        {hasTrigger ? (
          <Section
            id="trigger"
            title="Trigger"
            icon="target"
            sections={sections}
            trailing={
              <SectionAction label="Remove trigger component" onClick={() => onMeta(clearTriggerInstallPatch(), "component:remove-trigger")}>
                remove
              </SectionAction>
            }
          >
            <TriggerInspector target="volume" meta={volume.meta} onMeta={onMeta} />
          </Section>
        ) : null}
        {hasMaterial ? (
          <Section
            id="material"
            title="Material"
            icon="sphere"
            sections={sections}
            trailing={
              <SectionAction label="Remove material assignment" onClick={() => onMeta(clearMaterialAssignmentPatch(), "component:remove-material")}>
                remove
              </SectionAction>
            }
          >
            <RuneLabel value={`materialId: ${String(volume.meta?.["materialId"])}`} mono size={11} color={ink} />
          </Section>
        ) : null}
        {!hasKindParams && !hasTrigger && !hasMaterial && !canAuthorTrigger("volume") ? (
          <EmptyState
            icon="settings"
            title="No components"
            description="This volume has no optional components. Games that register trigger actions enable Add trigger here."
          />
        ) : null}
      </>
    );
    body = (
      <RuneView gap={7}>
        <ObjectHeader
          kind={volume.kind}
          id={volume.id}
          label={volume.label ?? ""}
          placeholder={volume.id}
          locked={isEditorObjectLocked(document, volume.id)}
          onLabel={(value) => session.dispatch({ type: "setVolume", id: volume.id, patch: { label: value } }, { coalesce: `label:${volume.id}` })}
        />
        {activeTab === "inspector" ? (
          <>
            <Section
              id="transform"
              title="Transform"
              icon="move"
              sections={sections}
              trailing={
                volume.shape === "box" ? (
                  <SectionAction label={linkedExtents ? "Unlink extents" : "Link extents (uniform)"} active={linkedExtents} onClick={() => setLinkedExtents((value) => !value)}>
                    link
                  </SectionAction>
                ) : undefined
              }
            >
              <RuneView gap={5}>
                <FieldRow label="Center">
                  {(["x", "y", "z"] as const).map((axis) => (
                    <AxisNumberField
                      key={axis}
                      axis={axis}
                      label={axis}
                      step={0.5}
                      value={volume.center[axis]}
                      onCommit={(value) =>
                        session.dispatch(
                          { type: "setVolume", id: volume.id, patch: { center: { ...volume.center, [axis]: value } } },
                          { coalesce: `center:${axis}:${volume.id}` },
                        )
                      }
                    />
                  ))}
                </FieldRow>
                {volume.shape !== "box" ? (
                  <FieldRow label="Radius">
                    <AxisNumberField
                      label="r"
                      step={0.5}
                      value={volume.radius ?? 5}
                      onCommit={(value) => session.dispatch({ type: "setVolume", id: volume.id, patch: { radius: Math.max(0.5, value) } }, { coalesce: `radius:${volume.id}` })}
                    />
                  </FieldRow>
                ) : null}
                {volume.shape === "cylinder" ? (
                  <FieldRow label="Height">
                    <AxisNumberField
                      label="h"
                      step={0.5}
                      value={volume.height ?? 4}
                      onCommit={(value) => session.dispatch({ type: "setVolume", id: volume.id, patch: { height: Math.max(0.5, value) } }, { coalesce: `height:${volume.id}` })}
                    />
                  </FieldRow>
                ) : null}
                {volume.shape === "box" ? (
                  <FieldRow label="Extents">
                    {(["x", "y", "z"] as const).map((axis) => (
                      <AxisNumberField
                        key={axis}
                        axis={axis}
                        label={axis}
                        step={0.5}
                        value={volume.halfExtents?.[axis] ?? 5}
                        onCommit={(value) => setExtent(axis, value)}
                      />
                    ))}
                  </FieldRow>
                ) : null}
              </RuneView>
            </Section>
            <Section id="appearance" title="Appearance" icon="sphere" sections={sections}>
              <KindColorFields
                kind={volume.kind}
                color={volume.color}
                onKind={(kind) => session.dispatch({ type: "setVolume", id: volume.id, patch: { kind } }, { coalesce: `kind:${volume.id}` })}
                onColor={(color) => session.dispatch({ type: "setVolume", id: volume.id, patch: { color } }, { coalesce: `color:${volume.id}` })}
              />
            </Section>
            <Section id="placement" title="Placement" icon="pin" sections={sections}>
              <RuneView gap={7}>
                <ClearanceField meta={volume.meta} onMeta={onMeta} />
                <ParentField session={session} id={volume.id} />
              </RuneView>
            </Section>
          </>
        ) : (
          componentCards
        )}
      </RuneView>
    );
  } else if (selectedPath !== undefined) {
    const path = selectedPath;
    const onMeta = (patch: Record<string, unknown>, coalesce: string) =>
      session.dispatch({ type: "setPath", id: path.id, patch: { meta: { ...path.meta, ...patch } } }, { coalesce: `${coalesce}:${path.id}` });
    body = (
      <RuneView gap={7}>
        <ObjectHeader
          kind={path.kind}
          id={path.id}
          label={path.label ?? ""}
          placeholder={path.id}
          locked={isEditorObjectLocked(document, path.id)}
          onLabel={(value) => session.dispatch({ type: "setPath", id: path.id, patch: { label: value } }, { coalesce: `label:${path.id}` })}
        />
        {activeTab === "inspector" ? (
          <>
            <Section id="path" title="Path" icon="spline" sections={sections}>
              <RuneView gap={5}>
                <FieldRow label="Width">
                  <AxisNumberField
                    label="w"
                    step={0.5}
                    value={path.width ?? 4}
                    onCommit={(value) => session.dispatch({ type: "setPath", id: path.id, patch: { width: Math.max(0.5, value) } }, { coalesce: `width:${path.id}` })}
                  />
                </FieldRow>
                <RuneLabel value={`${path.points.length} points`} size={10} color={muted} />
                {pathPoint !== null && pathPoint.pathId === path.id ? (
                  <RuneView {...panelStyle} gap={5} padding={7}>
                    <RuneLabel value={`Point ${pathPoint.index + 1}/${path.points.length}`} size={10} color={ink} />
                    <RuneView layout="row" gap={5}>
                      <EditorRuneButton label="Insert point" size={10} grow={1}
                        run={() => {
                          const at = pathPoint.index;
                          const points = [...path.points.slice(0, at + 1), { ...path.points[at]! }, ...path.points.slice(at + 1)];
                          session.dispatch({ type: "setPath", id: path.id, patch: { points } });
                        }} />
                      <EditorRuneButton label="Delete point" size={10} color={rose} grow={1} disabled={path.points.length <= 2}
                        run={() => {
                          const points = path.points.filter((_, index) => index !== pathPoint.index);
                          ui.patch({ pathPoint: null });
                          session.dispatch({ type: "setPath", id: path.id, patch: { points } });
                        }} />
                    </RuneView>
                  </RuneView>
                ) : (
                  <RuneLabel value="Click a vertex sphere in the viewport to edit points." size={10} color={muted} />
                )}
              </RuneView>
            </Section>
            <Section id="appearance" title="Appearance" icon="sphere" sections={sections}>
              <KindColorFields
                kind={path.kind}
                color={path.color}
                onKind={(kind) => session.dispatch({ type: "setPath", id: path.id, patch: { kind } }, { coalesce: `kind:${path.id}` })}
                onColor={(color) => session.dispatch({ type: "setPath", id: path.id, patch: { color } }, { coalesce: `color:${path.id}` })}
              />
            </Section>
            <Section id="placement" title="Placement" icon="pin" sections={sections}>
              <ParentField session={session} id={path.id} />
            </Section>
          </>
        ) : isSceneKind(path.kind) ? (
          <Section id="kindParams" title="Kind parameters" icon="settings" sections={sections}>
            <KindInspector object={pathObject(path)} meta={path.meta} onMeta={onMeta} environment={document.environment} />
          </Section>
        ) : (
          <EmptyState icon="settings" title="No components" description="This path's kind registers no parameter schema." />
        )}
      </RuneView>
    );
  } else if (selectedNote !== undefined) {
    const note = selectedNote;
    body = (
      <RuneView gap={7}>
        <ObjectHeader kind="note" id={note.id} label={note.text.slice(0, 32)} placeholder={note.id} locked={false} />
        <Section id="note" title="Note" icon="note" sections={sections}>
          <RuneField {...fieldStyle} height={96} multiline label="Note text" value={note.text}
            onChange={text => session.dispatch({ type: "setNote", id: note.id, patch: { text } }, { coalesce: `text:${note.id}` })} />
        </Section>
        <Section id="transform" title="Transform" icon="move" sections={sections}>
          <FieldRow label="Position">
            {(["x", "y", "z"] as const).map((axis) => (
              <AxisNumberField
                key={axis}
                axis={axis}
                label={axis}
                step={0.5}
                value={note.position[axis]}
                onCommit={(value) =>
                  session.dispatch(
                    { type: "setNote", id: note.id, patch: { position: { ...note.position, [axis]: value } } },
                    { coalesce: `npos:${axis}:${note.id}` },
                  )
                }
              />
            ))}
          </FieldRow>
        </Section>
      </RuneView>
    );
  } else if (liveEntity !== null) {
    body = (
      <RuneView gap={7}>
        <ObjectHeader kind={liveEntity.role} id={liveEntity.id} label={liveEntity.name} placeholder={liveEntity.id} locked={false} />
        <Section id="live" title="Live entity" icon="walk" sections={sections}>
          <RuneView gap={3}>
            <RuneLabel value={`x ${liveEntity.position[0].toFixed(1)} · y ${liveEntity.position[1].toFixed(1)} · z ${liveEntity.position[2].toFixed(1)}`} mono size={11} color={ink} />
            <RuneLabel value="Read-only live world object — edit its source data to move it permanently." size={10} color={muted} />
          </RuneView>
        </Section>
      </RuneView>
    );
  } else if (liveObject !== null) {
    body = (
      <RuneView gap={7}>
        <ObjectHeader kind="prop" id={liveObject.instanceId} label={liveObject.catalogId} placeholder={liveObject.instanceId} locked={false} />
        <Section id="live" title="Live object" icon="cube" sections={sections}>
          <RuneView gap={3}>
            <RuneLabel value={`x ${liveObject.position[0].toFixed(1)} · y ${liveObject.position[1].toFixed(1)} · z ${liveObject.position[2].toFixed(1)}`} mono size={11} color={ink} />
            <RuneLabel value="Read-only live world object — edit its source data to move it permanently." size={10} color={muted} />
          </RuneView>
        </Section>
      </RuneView>
    );
  } else {
    body = (
      creatorPolicy !== undefined && !(creatorPolicy.maxSimulationParticles || creatorPolicy.maxFireCells || creatorPolicy.maxPopulation || creatorPolicy.maxForceFields) ? <EmptyState icon="cursor" title="Nothing selected" description="Select an object to edit it, or use Add to place approved content." /> : <SimulationInspector session={session} creatorPolicy={creatorPolicy} />
    );
  }

  const tabs = [
    { id: "inspector", label: "Inspector" },
    { id: "components", label: "Components" },
    { id: "materials", label: "Materials" },
  ] as const;
  return <RuneView {...(width === undefined ? { width: { fraction: 1 } } : { width })}
    {...(height === undefined ? { height: { fraction: 1 } } : { height })} clip>
    <RuneView layout="row" height={tabHeight} shrink={false} gap={2} padding={3}
      border={{ width: 1, color: line }} role="tablist" label="Inspector tabs">
      {tabs.map(({ id, label }) => <EditorRuneButton key={id} role="tab" label={label} active={activeTab === id}
        size={11} height={26} grow={1} run={() => selectTab(id)} />)}
      {onClose === undefined ? null : <EditorRuneButton icon="close" accessibleLabel="Close inspector"
        size={11} height={26} run={onClose} />}
    </RuneView>
    <RuneView scroll {...(height === undefined ? { grow: 1 } : { height: Math.max(0, height - tabHeight) })}>
      <RuneView key={selectedId ?? ""} padding={8}>{body}</RuneView>
    </RuneView>
  </RuneView>;
}
