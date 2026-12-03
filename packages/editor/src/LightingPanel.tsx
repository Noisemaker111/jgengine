/** @jsxImportSource @jgengine/core/ui/jsx */
import { useSyncExternalStore } from "@jgengine/core/ui/jsx";

import type { EditorColorGrading, EditorDocument, EditorEnvironment, EditorLightProbe, EditorSession, EditorSkyPreset, EnvironmentSource } from "@jgengine/core/editor/index";
import { bakeLightProbe } from "@jgengine/core/editor/environment";
import { editorDocumentBounds } from "@jgengine/core/editor/document";
import { GRASS_STYLE_SCHEMA, resolveGrassStyle } from "@jgengine/core/grass/grassStyle";
import { resolveVolumetricClouds, VOLUMETRIC_CLOUDS_SCHEMA } from "@jgengine/core/sky/volumetricClouds";

import { RuneView } from "@jgengine/core/ui/rune/primitives.view";

import { EditorRuneButton, editorRuneTheme } from "./shell/runeChrome";
import { RuneColorInput } from "./shell/RuneColorInput";
import { RuneNumberField, RuneTextField } from "./shell/runeFields";
import { RuneWorkspacePanel, WorkspaceLabel, WorkspaceNote, WorkspaceRange, WorkspaceSelect, WorkspaceToggle } from "./shell/runeWorkspaceFields";
import { NestedSchemaSection } from "./NestedSchemaSection";

const PRESETS: readonly { id: EditorSkyPreset; label: string; hint: string }[] = [
  { id: "day", label: "Day", hint: "Clear daylight sky" },
  { id: "dusk", label: "Dusk", hint: "Warm horizon, cooler zenith" },
  { id: "night", label: "Night", hint: "Low sun, dark dome" },
];

/** Engine-aligned defaults shown when the document has no environment bag yet. */
const DISPLAY_DEFAULTS = {
  preset: "day" as EditorSkyPreset,
  timeOfDay: false,
  sunIntensity: 1,
  ambientIntensity: 0.45,
  sunAzimuth: 0,
  sunElevation: 68,
  fogNear: 80,
  fogFar: 400,
  fogColor: "",
  horizonColor: "",
  zenithColor: "",
};

function readDisplay(env: EditorEnvironment | undefined) {
  return {
    preset: env?.preset ?? DISPLAY_DEFAULTS.preset,
    timeOfDay: env?.timeOfDay ?? DISPLAY_DEFAULTS.timeOfDay,
    sunIntensity: env?.sunIntensity ?? DISPLAY_DEFAULTS.sunIntensity,
    ambientIntensity: env?.ambientIntensity ?? DISPLAY_DEFAULTS.ambientIntensity,
    sunAzimuth: env?.sunAzimuth ?? DISPLAY_DEFAULTS.sunAzimuth,
    sunElevation: env?.sunElevation ?? DISPLAY_DEFAULTS.sunElevation,
    fogNear: env?.fog?.near ?? DISPLAY_DEFAULTS.fogNear,
    fogFar: env?.fog?.far ?? DISPLAY_DEFAULTS.fogFar,
    fogColor: env?.fog?.color ?? DISPLAY_DEFAULTS.fogColor,
    horizonColor: env?.horizonColor ?? DISPLAY_DEFAULTS.horizonColor,
    zenithColor: env?.zenithColor ?? DISPLAY_DEFAULTS.zenithColor,
  };
}

/**
 * A new irradiance volume sized to the scene's authored extent: one grid over the whole play space,
 * so the first bake already covers it. The author shrinks it to a room when it should be enclosed.
 */
function newProbe(doc: EditorDocument, index: number): EditorLightProbe {
  const bounds = editorDocumentBounds(doc);
  const halfX = bounds === null ? 30 : Math.max(30, (bounds.max.x - bounds.min.x) / 2 + 12);
  const halfZ = bounds === null ? 30 : Math.max(30, (bounds.max.z - bounds.min.z) / 2 + 12);
  return {
    id: `probes-${index + 1}`,
    label: `Volume ${index + 1}`,
    center: [0, 4, 0],
    size: [Math.round(halfX * 2), 12, Math.round(halfZ * 2)],
    resolution: [4, 2, 4],
    bake: { skyVisibility: 0.4, ceilingColor: "#b8b2a4", floorColor: "#494339", fillIntensity: 0.6 },
  };
}

/**
 * Lighting workspace panel — edits `document.environment` (sky preset, time-of-day, intensities,
 * fog, optional horizon/zenith colors, the volumetric cloud layer, local lights and baked light-probe volumes) through the
 * session undo stack. No fabricated runtime data: empty document shows defaults as display
 * placeholders; the first edit writes a real bag.
 *
 * @internal
 */
export function LightingPanel({ session, width, height }: { session: EditorSession; width: number; height: number }) {
  const state = useSyncExternalStore(session.subscribe, session.getState, session.getState);
  const env = state.document.environment;
  const display = readDisplay(env);
  const source = env?.source;
  const pointLights = env?.pointLights ?? [];
  const probes = env?.probes ?? [];
  const grading = env?.grading;
  const exposure = grading?.autoExposure;
  const clouds = env?.volumetricClouds;
  const current = () => session.getState().document.environment;
  const { line, amber } = editorRuneTheme.colors;

  const commit = (next: EditorEnvironment | undefined, coalesce?: string) => {
    session.dispatch({ type: "setEnvironment", environment: next }, coalesce === undefined ? undefined : { coalesce });
  };

  const set = <K extends keyof EditorEnvironment,>(key: K, value: EditorEnvironment[K], coalesce: string) => {
    const next = { ...current() };
    if (value === undefined) delete next[key];
    else next[key] = value;
    commit(Object.keys(next).length === 0 ? undefined : next, coalesce);
  };

  const patchGrading = (partial: EditorColorGrading) => {
    const next = { ...current()?.grading, ...partial };
    for (const key of Object.keys(next) as (keyof EditorColorGrading)[]) {
      if (next[key] === undefined) delete next[key];
    }
    set("grading", Object.keys(next).length === 0 ? undefined : next, "env:grading");
  };

  const patchFog = (partial: { near?: number; far?: number; color?: string | undefined }, coalesce: string) => {
    const { color, ...range } = { ...current()?.fog, ...partial };
    const next = color === undefined ? range : { ...range, color };
    set("fog", Object.keys(next).length === 0 ? undefined : next, coalesce);
  };

  const patchLight = (index: number, partial: Partial<(typeof pointLights)[number]>) => {
    const lights = current()?.pointLights;
    if (lights?.[index] === undefined) return;
    set("pointLights", lights.map((light, i) => i === index ? { ...light, ...partial } : light), "env:pointLights");
  };

  const patchProbe = (index: number, update: (probe: EditorLightProbe) => EditorLightProbe) => {
    const volumes = current()?.probes;
    if (volumes?.[index] === undefined) return;
    set("probes", volumes.map((probe, i) => i === index ? update(probe) : probe), "env:probes");
  };

  const degrees = (value: number) => `${Math.round(value)}°`;
  const meters = (value: number) => `${Math.round(value)}m`;
  const multiplier = (value: number) => `${value.toFixed(2)}×`;
  const section = { gap: 5, padding: [7, 0, 0, 0] as const, border: { width: 1, color: line } };
  const card = { gap: 4, padding: 5, border: { width: 1, color: line }, radius: 5 };

  return (
    <RuneWorkspacePanel label="Lighting" width={width} height={height} actions={env === undefined ? null :
      <EditorRuneButton label="Clear" accessibleLabel="Clear authored environment" variant="button" height={25}
        tooltip="Clear authored environment so world.ts fallbacks apply" run={() => commit(undefined)} />
    }>
      <WorkspaceNote>{env === undefined ? "Defaults shown — first edit authors the bag" : "Scene document environment"}</WorkspaceNote>
      <RuneView gap={5}>
        <WorkspaceLabel>Sky preset</WorkspaceLabel>
        <RuneView layout="row" gap={4}>
          {PRESETS.map(entry => (
            <EditorRuneButton key={entry.id} label={entry.label} tooltip={entry.hint} active={display.preset === entry.id}
              variant="button" height={26} grow={1} run={() => set("preset", entry.id, "env:preset")} />
          ))}
        </RuneView>
        <WorkspaceToggle label="Drive from time of day" value={display.timeOfDay} onChange={value => set("timeOfDay", value, "env:tod")} />
      </RuneView>

      <RuneView {...section}>
        <NestedSchemaSection schema={GRASS_STYLE_SCHEMA} label="Grass style" accent="#7fbf4d"
          note="How every grass and ground-cover patch in the scene is drawn, cartoon to photoreal; a patch's own style overrides it."
          authored={env?.grassStyle} effective={{ ...resolveGrassStyle(undefined, env?.grassStyle, undefined) }}
          onChange={(next, coalesce) => set("grassStyle", next, `env:grassStyle:${coalesce}`)} />
      </RuneView>

      <RuneView {...section}>
        <WorkspaceToggle label="Volumetric clouds" value={clouds !== undefined}
          onChange={enabled => set("volumetricClouds", enabled ? {} : undefined, "env:clouds:toggle")} />
        {clouds === undefined ? null : (
          <NestedSchemaSection schema={VOLUMETRIC_CLOUDS_SCHEMA} label="Cloud layer" accent="#9cc4e4"
            note="The raymarched cloud deck; the weather's cloud cover thickens it. Clear resets it to the engine defaults."
            authored={{ ...clouds }} effective={{ ...resolveVolumetricClouds(clouds) }}
            onChange={(next, coalesce) => set("volumetricClouds", next ?? {}, `env:clouds:${coalesce}`)} />
        )}
      </RuneView>

      <RuneView {...section}>
        <RuneView layout="row" items="center" justify="between">
          <WorkspaceLabel>Point lights</WorkspaceLabel>
          <EditorRuneButton label="Add" accessibleLabel="Add point light" variant="button" height={25}
            run={() => set("pointLights", [...pointLights, { position: [0, 3, 0], color: "#ffd6a0", intensity: 2, distance: 12, decay: 2 }], "env:pointLights")} />
        </RuneView>
        {pointLights.length > 8 ? <WorkspaceNote color={amber}>Runtime budget: 8 point lights; extras are clamped.</WorkspaceNote> : null}
        {pointLights.map((light, index) => {
          const label = `Light ${index + 1}`;
          return (
            <RuneView key={index} role="group" label={label} {...card}>
              <RuneView layout="row" items="center" justify="between">
                <WorkspaceLabel>{label}</WorkspaceLabel>
                <EditorRuneButton label="Remove" accessibleLabel={`Remove ${label}`} variant="button" height={25}
                  run={() => set("pointLights", pointLights.filter((_, i) => i !== index), "env:pointLights")} />
              </RuneView>
              <RuneView layout="row" gap={4}>
                {(["x", "y", "z"] as const).map((axis, axisIndex) => (
                  <RuneNumberField key={axis} label={axis.toUpperCase()} axis={axis} step={1} value={light.position[axisIndex]!}
                    onCommit={value => {
                      const position = [...(current()?.pointLights?.[index]?.position ?? light.position)] as [number, number, number];
                      position[axisIndex] = value;
                      patchLight(index, { position });
                    }} />
                ))}
              </RuneView>
              <WorkspaceLabel>Color</WorkspaceLabel>
              <RuneColorInput label={`${label} color`} value={light.color ?? "#ffffff"} fallback="#ffffff"
                onChange={color => patchLight(index, { color })} />
              <RuneNumberField label="Intensity" value={light.intensity ?? 1} min={0} onCommit={intensity => patchLight(index, { intensity })} />
            </RuneView>
          );
        })}
      </RuneView>

      <RuneView {...section}>
        <WorkspaceSelect label="Environment source" value={source?.kind ?? "gradient"} options={SOURCE_OPTIONS} onChange={kind => {
          const nextSource: EnvironmentSource = kind === "gradient"
            ? { kind, sky: "#87b5e0", ground: "#3d4a38" }
            : kind === "hdri" ? { kind, url: "" } : { kind: "cube", urls: ["", "", "", "", "", ""] };
          set("source", nextSource, "env:source");
        }} />
        {source?.kind === "hdri" ? (
          <RuneTextField label="HDRI URL" placeholder="https://…/environment.hdr" value={source.url}
            onChange={url => set("source", { ...source, url }, "env:sourceUrl")} />
        ) : null}
        {source?.kind === "cube" ? (
          <RuneTextField label="Face URLs" placeholder="Six URLs, comma-separated" value={source.urls.join(",")}
            onChange={value => set("source", { ...source, urls: value.split(",").slice(0, 6) as [string, string, string, string, string, string] }, "env:sourceCube")} />
        ) : null}
      </RuneView>

      <RuneView {...section}>
        <RuneView layout="row" items="center" justify="between" gap={4}>
          <WorkspaceLabel>Light probes</WorkspaceLabel>
          <RuneView layout="row" gap={4}>
            <EditorRuneButton label="Add" accessibleLabel="Add light probe" variant="button" height={25}
              tooltip="Add an irradiance volume around the scene centre, then bake it"
              run={() => set("probes", [...probes, newProbe(state.document, probes.length)], "env:probes")} />
            <EditorRuneButton label="Bake" accessibleLabel="Bake all light probes" variant="button" height={25} disabled={probes.length === 0}
              tooltip="Re-bake every volume from the document's lamps and its authored fill"
              run={() => set("probes", probes.map(probe => bakeLightProbe(probe, state.document)), "env:probes")} />
          </RuneView>
        </RuneView>
        <WorkspaceNote>Ambient baked per volume: interiors take their own fill instead of the sky's.</WorkspaceNote>
        {probes.map((probe, index) => (
          <RuneView key={probe.id} {...card}>
            <WorkspaceLabel>{probe.label ?? probe.id}</WorkspaceLabel>
            <RuneView layout="row" gap={4}>
              <EditorRuneButton label="Bake" accessibleLabel={`Bake ${probe.label ?? probe.id}`} variant="button" height={25}
                tooltip="Bake this volume from the document's lamps" run={() => patchProbe(index, value => bakeLightProbe(value, session.getState().document))} />
              <EditorRuneButton label="Remove" accessibleLabel={`Remove ${probe.label ?? probe.id}`} variant="button" height={25}
                run={() => set("probes", probes.filter((_, i) => i !== index), "env:probes")} />
            </RuneView>
            <WorkspaceRange label="Sky reach" value={probe.bake?.skyVisibility ?? 0.4} min={0} max={1} step={0.05}
              format={value => value <= 0.001 ? "enclosed" : value.toFixed(2)}
              onChange={skyVisibility => patchProbe(index, value => ({ ...value, bake: { ...value.bake, skyVisibility } }))} />
            <WorkspaceNote>{`${probe.samples === undefined ? "not baked" : `${probe.resolution.join("×")} probes baked`} · ${probe.size.map(extent => Math.round(extent)).join("×")} m`}</WorkspaceNote>
          </RuneView>
        ))}
      </RuneView>

      <RuneView {...section}>
        <WorkspaceLabel>Sun & ambient</WorkspaceLabel>
        <WorkspaceRange label="Sun" value={display.sunIntensity} min={0} max={3} step={0.05}
          onChange={value => set("sunIntensity", value, "env:sun")} />
        <WorkspaceRange label="Ambient" value={display.ambientIntensity} min={0} max={2} step={0.05}
          onChange={value => set("ambientIntensity", value, "env:ambient")} />
        <WorkspaceRange label="Bearing" value={display.sunAzimuth} min={0} max={360} step={1} format={degrees}
          onChange={value => set("sunAzimuth", value, "env:sunAzimuth")} />
        <WorkspaceRange label="Height" value={display.sunElevation} min={0} max={90} step={1} format={degrees}
          onChange={value => set("sunElevation", value, "env:sunElevation")} />
      </RuneView>

      <RuneView {...section}>
        <WorkspaceLabel>Fog</WorkspaceLabel>
        <WorkspaceRange label="Near" value={display.fogNear} min={0} max={500} step={1} format={meters}
          onChange={near => patchFog({ near }, "env:fogNear")} />
        <WorkspaceRange label="Far" value={display.fogFar} min={10} max={2000} step={5} format={meters}
          onChange={far => patchFog({ far }, "env:fogFar")} />
        <RuneTextField label="Fog color" placeholder="#a8c4d8" value={display.fogColor}
          onChange={color => patchFog({ color: color.trim() || undefined }, "env:fogColor")} />
      </RuneView>

      <RuneView {...section}>
        <RuneView layout="row" items="center" justify="between">
          <WorkspaceLabel>Colour grade</WorkspaceLabel>
          {grading === undefined ? null : (
            <EditorRuneButton label="Clear" accessibleLabel="Clear colour grade" variant="button" height={25}
              tooltip="Remove the authored grade; the game's own post chain applies unchanged" run={() => set("grading", undefined, "env:grading")} />
          )}
        </RuneView>
        <WorkspaceNote>Baked into a small LUT applied after tone mapping. Swatches tint their band; white leaves it alone.</WorkspaceNote>
        {([["shadows", "Shadows", "#2a3a52"], ["midtones", "Midtones", "#e8e2d6"], ["highlights", "Highlights", "#ffe9c4"]] as const).map(([key, label, placeholder]) => (
          <RuneView key={key} gap={3}>
            <RuneView layout="row" items="center" justify="between">
              <WorkspaceNote>{label}</WorkspaceNote>
              {grading?.[key] === undefined ? null : (
                <EditorRuneButton label="×" accessibleLabel={`Clear ${label.toLowerCase()} tint`} variant="button" height={23}
                  run={() => patchGrading({ [key]: undefined })} />
              )}
            </RuneView>
            <RuneColorInput label={`Grade ${label.toLowerCase()} tint`} value={grading?.[key] ?? placeholder} fallback={placeholder}
              onChange={value => patchGrading({ [key]: value })} />
          </RuneView>
        ))}
        <WorkspaceRange label="Tint" value={grading?.tint ?? 0.45} min={0} max={1} step={0.01}
          onChange={tint => patchGrading({ tint })} />
        <WorkspaceRange label="Saturation" value={grading?.saturation ?? 1} min={0} max={2} step={0.01}
          onChange={saturation => patchGrading({ saturation })} />
        <WorkspaceRange label="Contrast" value={grading?.contrast ?? 1} min={0.5} max={1.6} step={0.01}
          onChange={contrast => patchGrading({ contrast })} />
        <WorkspaceRange label="Min exposure" value={exposure?.min ?? 0.5} min={0.1} max={1} step={0.05} format={multiplier}
          onChange={min => patchGrading({ autoExposure: { ...current()?.grading?.autoExposure, min } })} />
        <WorkspaceRange label="Max exposure" value={exposure?.max ?? 2.5} min={1} max={6} step={0.05} format={multiplier}
          onChange={max => patchGrading({ autoExposure: { ...current()?.grading?.autoExposure, max } })} />
        <WorkspaceNote>Auto-exposure meters the frame toward 18% grey and stays inside this range, so a dark room lifts instead of crushing.</WorkspaceNote>
      </RuneView>

      <RuneView {...section}>
        <WorkspaceLabel>Sky colors (optional)</WorkspaceLabel>
        <RuneTextField label="Horizon" placeholder="#87ceeb" value={display.horizonColor}
          onChange={value => set("horizonColor", value.trim() || undefined, "env:horizon")} />
        <RuneTextField label="Zenith" placeholder="#1e3a5f" value={display.zenithColor}
          onChange={value => set("zenithColor", value.trim() || undefined, "env:zenith")} />
      </RuneView>
    </RuneWorkspacePanel>
  );
}

const SOURCE_OPTIONS = [
  { value: "gradient", label: "Gradient" },
  { value: "hdri", label: "HDRI / EXR" },
  { value: "cube", label: "Cube map" },
];
