/** @jsxImportSource @jgengine/core/ui/jsx */
import type { CreatorPolicy } from "@jgengine/core/editor/creatorStorage";
import { useState } from "@jgengine/core/ui/jsx";
import type { EditorSession } from "@jgengine/core/editor/commands";
import type { EditorSimulation } from "@jgengine/core/editor/simulation";
import { effectNames } from "@jgengine/core/vfx/effectLibrary";
import type { AuthoredWeatherConfig, AuthoredWeatherMode } from "@jgengine/core/weather/authoredWeather";
import { withField } from "@jgengine/core/data/withField";
import { ANDERSON_FUEL_MODELS, MOISTURE_SCENARIOS, NON_BURNABLE_FUEL_MODELS, SCOTT_BURGAN_FUEL_MODELS } from "@jgengine/core/fire/fuelModels";
import { useStoreSelector } from "./useStoreSelector";
import { RuneField, RuneLabel, RuneView } from "@jgengine/core/ui/rune/primitives.view";
import { EditorRuneButton } from "./shell/runeChrome";
import { RuneBooleanField, RuneNumberField, RuneSelectField, RuneTextField } from "./shell/runeFields";

const fuelCodes = [...Object.keys(SCOTT_BURGAN_FUEL_MODELS), ...Object.keys(ANDERSON_FUEL_MODELS), ...Object.keys(NON_BURNABLE_FUEL_MODELS)];
const modes: AuthoredWeatherMode[] = ["clear", "rain", "snow", "mixed", "dust"];

function NumberInput({ label, value, onChange, min = 0, step = 0.1 }: { label: string; value: number; onChange: (value: number) => void; min?: number; step?: number }) {
  return <RuneNumberField label={label} value={value} min={min} step={step} onCommit={onChange} />;
}

/** Production authoring controls share the same validated command and undo history as RPC.
 * @capability simulation-inspector author weather schedules, effects, fire, wind zones, forces and habitats with validated undoable controls
 */
export function SimulationInspector({ session, creatorPolicy }: { session: EditorSession; creatorPolicy?: CreatorPolicy | undefined }) {
  const simulation = useStoreSelector(session, (state) => state.document.simulation);
  const [error, setError] = useState<string | null>(null);
  const [advanced, setAdvanced] = useState<string | null>(null);
  const [species, setSpecies] = useState("");
  const weather = simulation?.weather ?? {};
  const allowWeather = creatorPolicy === undefined || (creatorPolicy.maxSimulationParticles ?? 0) >= 5556;
  const allowEmitters = creatorPolicy === undefined || (creatorPolicy.maxSimulationParticles ?? 0) > 0;
  const allowFire = creatorPolicy === undefined || (creatorPolicy.maxFireCells ?? 0) > 0;
  const allowFlocks = creatorPolicy === undefined || (creatorPolicy.maxPopulation ?? 0) > 0;
  const allowForces = creatorPolicy === undefined || (creatorPolicy.maxForceFields ?? 0) > 0;

  function update(next: EditorSimulation): void {
    try { session.dispatch({ type: "setSimulation", simulation: next }); setError(null); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
  }
  function setWeather(next: AuthoredWeatherConfig): void { update({ ...simulation, weather: next }); }
  function id(prefix: string, rows: readonly { id: string }[]): string {
    let index = 1;
    while (rows.some((row) => row.id === `${prefix}-${index}`)) index += 1;
    return `${prefix}-${index}`;
  }

  return <RuneView gap={12} padding={10} label="Simulation authoring">
    <RuneLabel size={14} weight={650}>Weather & simulation</RuneLabel>
    <RuneLabel size={11}>Metres · game seconds · wind on world X/Z. Save stores authored inputs; play state saves separately.</RuneLabel>
    {error !== null ? <RuneLabel size={11} color="#fda4af">{error}</RuneLabel> : null}
    <RuneView gap={5} hidden={!allowWeather}><RuneLabel size={11} weight={650}>Ambient weather</RuneLabel>
      <RuneSelectField label="Weather mode" value={weather.ambient?.mode ?? "clear"} options={[...(modes.map((mode) => ({value:mode,label:mode})) ?? [])]} onChange={(value) => setWeather({ ...weather, ambient: { ...weather.ambient, mode: value as AuthoredWeatherMode, intensity: weather.ambient?.intensity ?? 1 } })} />
      <NumberInput label="Weather intensity" value={weather.ambient?.intensity ?? 0} onChange={(intensity) => setWeather({ ...weather, ambient: { mode: "clear", ...weather.ambient, intensity } })} />
      <NumberInput label="Temperature offset °C" min={-100} value={weather.ambient?.temperatureOffset ?? 0} onChange={(temperatureOffset) => setWeather({ ...weather, ambient: { mode: "clear", intensity: 0, ...weather.ambient, temperatureOffset } })} />
      <NumberInput label="Cloud cover" value={weather.ambient?.cloudCover ?? 0} onChange={(cloudCover) => setWeather({ ...weather, ambient: { mode: "clear", intensity: 0, ...weather.ambient, cloudCover } })} />
      <NumberInput label="Wind speed m/s" value={weather.wind?.speed ?? 0} onChange={(speed) => setWeather({ ...weather, wind: { ...weather.wind, speed } })} />
      <NumberInput label="Wind X direction" min={-1} value={weather.wind?.direction?.[0] ?? 1} onChange={(x) => setWeather({ ...weather, wind: { ...weather.wind, direction: [x, weather.wind?.direction?.[1] ?? 0] } })} />
      <NumberInput label="Wind Z direction" min={-1} value={weather.wind?.direction?.[1] ?? 0} onChange={(z) => setWeather({ ...weather, wind: { ...weather.wind, direction: [weather.wind?.direction?.[0] ?? 1, z] } })} />
    </RuneView>
    <RuneView gap={5} hidden={!allowWeather}><RuneLabel size={11} weight={650}>Named profiles</RuneLabel>
      {(weather.profiles ?? []).map((profile, index) => <RuneView gap={4} padding={4} key={profile.id}>
        <RuneTextField label={`Profile ${index + 1} id`} value={profile.id} onChange={(value) => {
          const nextId = value;
          setWeather({ ...weather, initialProfileId: weather.initialProfileId === profile.id ? nextId : weather.initialProfileId, profiles: weather.profiles!.map((row, i) => i === index ? { ...row, id: nextId } : row), schedule: weather.schedule?.map((row) => row.profileId === profile.id ? { ...row, profileId: nextId } : row) });
        }} />
        <RuneSelectField label={`Profile ${profile.id} mode`} value={profile.mode} options={[...(modes.map((mode) => ({value:mode,label:mode})) ?? [])]} onChange={(value) => setWeather({ ...weather, profiles: weather.profiles!.map((row, i) => i === index ? { ...row, mode: value as AuthoredWeatherMode } : row) })} />
        <NumberInput label={`Profile ${profile.id} intensity`} value={profile.intensity} onChange={(intensity) => setWeather({ ...weather, profiles: weather.profiles!.map((row, i) => i === index ? { ...row, intensity } : row) })} />
        <NumberInput label={`Profile ${profile.id} cloud cover`} value={profile.cloudCover ?? 0} onChange={(cloudCover) => setWeather({ ...weather, profiles: (weather.profiles ?? []).map((row, i) => i === index ? { ...row, cloudCover } : row) })} />
        <EditorRuneButton label="Remove profile" variant="button" padding={[0, 6, 0, 6]} run={() => setWeather({ ...weather, profiles: weather.profiles!.filter((_, i) => i !== index), initialProfileId: weather.initialProfileId === profile.id ? undefined : weather.initialProfileId, schedule: weather.schedule?.filter((row) => row.profileId !== profile.id) })} />
      </RuneView>)}
      <EditorRuneButton label="Add weather profile" variant="button" padding={[0, 6, 0, 6]} run={() => setWeather({ ...weather, profiles: [...(weather.profiles ?? []), { id: id("profile", weather.profiles ?? []), mode: "rain", intensity: 0.5 }] })} />
    </RuneView>
    <RuneView gap={5} hidden={!allowWeather}><RuneLabel size={11} weight={650}>Schedule</RuneLabel>
      {(weather.schedule ?? []).map((transition, index) => <RuneView gap={4} padding={4} key={index}>
        <RuneSelectField label={`Transition ${index + 1} profile`} value={transition.profileId} options={[...(weather.profiles?.map((profile) => ({value:profile.id,label:profile.id})) ?? [])]} onChange={(value) => setWeather({ ...weather, schedule: weather.schedule!.map((row, i) => i === index ? { ...row, profileId: value } : row) })} />
        <NumberInput label={`Transition ${index + 1} at seconds`} value={transition.atSeconds} onChange={(atSeconds) => setWeather({ ...weather, schedule: weather.schedule!.map((row, i) => i === index ? { ...row, atSeconds } : row) })} />
        <NumberInput label={`Transition ${index + 1} duration seconds`} value={transition.transitionSeconds ?? 0} onChange={(transitionSeconds) => setWeather({ ...weather, schedule: weather.schedule!.map((row, i) => i === index ? { ...row, transitionSeconds } : row) })} />
        <EditorRuneButton label="Remove transition" variant="button" padding={[0, 6, 0, 6]} run={() => setWeather({ ...weather, schedule: weather.schedule!.filter((_, i) => i !== index) })} />
      </RuneView>)}
      <EditorRuneButton label="Add transition" variant="button" padding={[0, 6, 0, 6]} disabled={!weather.profiles?.length} run={() => setWeather({ ...weather, schedule: [...(weather.schedule ?? []), { atSeconds: (weather.schedule?.at(-1)?.atSeconds ?? 0) + 10, profileId: weather.profiles![0]!.id, transitionSeconds: 2 }] })} />
      <NumberInput label="Repeat schedule every seconds (0 plays it once)" value={weather.repeatSeconds ?? 0} onChange={(repeatSeconds) => setWeather({ ...weather, repeatSeconds: repeatSeconds > 0 ? repeatSeconds : undefined })} />
    </RuneView>
    <RuneView gap={5} hidden={!allowWeather}><RuneLabel size={11} weight={650}>Local wind zones</RuneLabel>
      {(weather.zones ?? []).map((zone, index) => <RuneView gap={4} padding={4} key={zone.id}><RuneLabel size={10} color="#a3a3a3">{zone.id}</RuneLabel>
        <NumberInput label={`${zone.id} X metres`} min={-1e6} value={zone.center[0]} onChange={(x) => setWeather({ ...weather, zones: weather.zones!.map((row, i) => i === index ? { ...row, center: [x, row.center[1]] } : row) })} />
        <NumberInput label={`${zone.id} Z metres`} min={-1e6} value={zone.center[1]} onChange={(z) => setWeather({ ...weather, zones: weather.zones!.map((row, i) => i === index ? { ...row, center: [row.center[0], z] } : row) })} />
        <NumberInput label={`${zone.id} radius metres`} value={zone.radius} onChange={(radius) => setWeather({ ...weather, zones: weather.zones!.map((row, i) => i === index ? { ...row, radius } : row) })} />
        <NumberInput label={`${zone.id} speed m/s`} value={zone.wind?.speed ?? 0} onChange={(speed) => setWeather({ ...weather, zones: weather.zones!.map((row, i) => i === index ? { ...row, wind: { ...row.wind, speed } } : row) })} />
        <RuneBooleanField label="Radial wind" value={zone.radial ?? false} onChange={(value) => setWeather({ ...weather, zones: weather.zones!.map((row, i) => i === index ? { ...row, radial: value } : row) })} />
        <RuneSelectField label={`${zone.id} precipitation falls as`} value={zone.precipitationAs ?? ""} options={[({value:"",label:"as scheduled"}), ({value:"rain",label:"rain"}), ({value:"snow",label:"snow"})]} onChange={(value) => setWeather({ ...weather, zones: weather.zones!.map((row, i) => i === index ? withField(row, "precipitationAs", value === "rain" || value === "snow" ? value : undefined) : row) })} />
        <EditorRuneButton label="Remove wind zone" variant="button" padding={[0, 6, 0, 6]} run={() => setWeather({ ...weather, zones: weather.zones!.filter((_, i) => i !== index) })} />
      </RuneView>)}
      <EditorRuneButton label="Add wind zone" variant="button" padding={[0, 6, 0, 6]} run={() => setWeather({ ...weather, zones: [...(weather.zones ?? []), { id: id("wind", weather.zones ?? []), center: [0, 0], radius: 10, falloff: 5, wind: { direction: [1, 0], speed: 3 } }] })} />
    </RuneView>
    <RuneView gap={5} hidden={!allowForces}><RuneLabel size={11} weight={650}>Spatial forces</RuneLabel>
      {(simulation?.forces ?? []).map((field, index) => <RuneView gap={4} padding={4} key={index}>
        {([0, 1, 2] as const).map((axis) => <NumberInput key={axis} label={`Force ${index + 1} ${["X", "Y", "Z"][axis]} metres`} min={-1e6} value={field.center[axis]} onChange={(value) => update({ ...simulation, forces: simulation!.forces!.map((row, i) => i === index ? { ...row, center: row.center.map((entry, j) => j === axis ? value : entry) as [number, number, number] } : row) })} />)}
        {field.shape.kind === "sphere" ? <NumberInput label={`Force ${index + 1} radius metres`} value={field.shape.radius} onChange={(radius) => update({ ...simulation, forces: simulation!.forces!.map((row, i) => i === index ? { ...row, shape: { kind: "sphere", radius } } : row) })} /> : <RuneLabel size={10} color="#a3a3a3">Box bounds are available in advanced editing.</RuneLabel>}
        <NumberInput label={`Force ${index + 1} attraction m/s²`} min={-1e6} value={field.strength} onChange={(strength) => update({ ...simulation, forces: simulation!.forces!.map((row, i) => i === index ? { ...row, strength } : row) })} />
        <NumberInput label={`Force ${index + 1} vortex m/s²`} min={-1e6} value={field.vortex?.strength ?? 0} onChange={(strength) => update({ ...simulation, forces: simulation!.forces!.map((row, i) => i === index ? { ...row, vortex: { axis: [0, 1, 0], ...row.vortex, strength } } : row) })} />
        <NumberInput label={`Force ${index + 1} lift m/s²`} min={-1e6} value={field.vortex?.lift ?? 0} onChange={(lift) => update({ ...simulation, forces: simulation!.forces!.map((row, i) => i === index ? { ...row, vortex: { axis: [0, 1, 0], strength: 0, ...row.vortex, lift } } : row) })} />
        <NumberInput label={`Force ${index + 1} falloff`} value={field.attenuation ?? 1} onChange={(attenuation) => update({ ...simulation, forces: simulation!.forces!.map((row, i) => i === index ? { ...row, attenuation } : row) })} />
        <EditorRuneButton label="Remove force" variant="button" padding={[0, 6, 0, 6]} run={() => update({ ...simulation, forces: simulation!.forces!.filter((_, i) => i !== index) })} />
      </RuneView>)}
      <EditorRuneButton label="Add spatial force" variant="button" padding={[0, 6, 0, 6]} run={() => update({ ...simulation, forces: [...(simulation?.forces ?? []), { center: [0, 0, 0], shape: { kind: "sphere", radius: 10 }, strength: 0, attenuation: 1, vortex: { axis: [0, 1, 0], strength: 2, lift: 1 }, mask: 1 }] })} />
    </RuneView>
    <RuneView gap={5} hidden={!allowEmitters}><RuneLabel size={11} weight={650}>Named effects</RuneLabel>
      {(simulation?.emitters ?? []).map((emitter, index) => <RuneView gap={4} padding={4} key={emitter.id}><RuneLabel size={10} color="#a3a3a3">{emitter.id}</RuneLabel>
        <RuneSelectField label={`${emitter.id} effect`} value={emitter.effect ?? ""} options={[({value:"",label:"Custom config"}), ...(effectNames().map((name) => ({value:name,label:name})) ?? [])]} onChange={(value) => update({ ...simulation, emitters: simulation!.emitters!.map((row, i) => i === index ? (value === "" ? { ...withField(row, "effect", undefined), config: row.config ?? { rate: 8, max: 64, lifetime: { min: 1, max: 2 }, seed: row.id } } : withField({ ...row, effect: value }, "config", undefined)) : row) })} />
        {emitter.effect === undefined ? <>

          <RuneSelectField label={`${emitter.id} appearance`} value={emitter.options?.render?.shape ?? "point"} options={[...(["point", "streak", "flake", "flame", "smoke", "ribbon", "ripple"].map((shape) => ({value:shape,label:shape})) ?? [])]} onChange={(value) => update({ ...simulation, emitters: simulation!.emitters!.map((row, i) => i === index ? { ...row, options: { ...row.options, render: { shape: value as "point" | "streak" | "flake" | "flame" | "smoke" | "ribbon" | "ripple" } } } : row) })} />

          <NumberInput label={`${emitter.id} particles/second`} value={emitter.config?.rate ?? 0} onChange={(rate) => update({ ...simulation, emitters: simulation!.emitters!.map((row, i) => i === index ? { ...row, config: { ...row.config, rate } } : row) })} />

          <NumberInput label={`${emitter.id} particle capacity`} step={1} value={emitter.config?.max ?? 512} onChange={(max) => update({ ...simulation, emitters: simulation!.emitters!.map((row, i) => i === index ? { ...row, config: { ...row.config, max } } : row) })} />

        </> : <RuneLabel size={10} color="#a3a3a3">{emitter.effect}</RuneLabel>}
        {(["x", "y", "z"] as const).map((axis) => <NumberInput key={axis} label={`${emitter.id} ${axis.toUpperCase()} metres`} min={-1e6} value={emitter.position[axis]} onChange={(value) => update({ ...simulation, emitters: simulation!.emitters!.map((row, i) => i === index ? { ...row, position: { ...row.position, [axis]: value } } : row) })} />)}
        <RuneBooleanField label="Spawning" value={emitter.options?.active !== false} onChange={(value) => update({ ...simulation, emitters: simulation!.emitters!.map((row, i) => i === index ? { ...row, options: { ...row.options, active: value } } : row) })} />
        <RuneSelectField label={`${emitter.id} fire area`} value={emitter.fireAreaId ?? ""} options={[({value:"",label:"Independent"}), ...(simulation?.fires?.map((area) => ({value:area.id,label:area.id})) ?? [])]} onChange={(value) => update({ ...simulation, emitters: simulation!.emitters!.map((row, i) => i === index ? withField(row, "fireAreaId", value || undefined) : row) })} />
        <EditorRuneButton label="Remove emitter" variant="button" padding={[0, 6, 0, 6]} run={() => update({ ...simulation, emitters: simulation!.emitters!.filter((_, i) => i !== index) })} />
      </RuneView>)}
      <EditorRuneButton label="Add named emitter" variant="button" padding={[0, 6, 0, 6]} run={() => update({ ...simulation, emitters: [...(simulation?.emitters ?? []), { id: id("emitter", simulation?.emitters ?? []), position: { x: 0, y: 1, z: 0 }, effect: effectNames()[0]! }] })} />
    </RuneView>
    <RuneView gap={5} hidden={!allowFire}><RuneLabel size={11} weight={650}>Fire areas</RuneLabel>
      {(simulation?.fires ?? []).map((area, index) => <RuneView gap={4} padding={4} key={area.id}><RuneLabel size={10} color="#a3a3a3">{area.id}</RuneLabel>
        {(["x", "y", "z"] as const).map((axis) => <NumberInput key={axis} label={`${area.id} ${axis.toUpperCase()} metres`} min={-1e6} value={area.position[axis]} onChange={(value) => update({ ...simulation, fires: simulation!.fires!.map((row, i) => i === index ? { ...row, position: { ...row.position, [axis]: value } } : row) })} />)}
        <NumberInput label={`${area.id} cell size metres`} value={area.config.cellSize} onChange={(cellSize) => update({ ...simulation, fires: simulation!.fires!.map((row, i) => i === index ? { ...row, config: { ...row.config, cellSize } } : row) })} />
        {typeof area.fuel !== "object" ? <RuneSelectField label={`${area.id} fuel model`} value={area.fuel ?? "GR2"} options={[...(fuelCodes.map((code) => ({value:code,label:code})) ?? [])]} onChange={(value) => update({ ...simulation, fires: simulation!.fires!.map((row, i) => i === index ? { ...row, fuel: value } : row) })} /> : <RuneLabel size={10} color="#a3a3a3">Per-cell fuel map</RuneLabel>}
        <RuneSelectField label={`${area.id} moisture scenario`} value={area.moisture ?? "D2L2"} options={[...(Object.keys(MOISTURE_SCENARIOS).map((code) => ({value:code,label:code})) ?? [])]} onChange={(value) => update({ ...simulation, fires: simulation!.fires!.map((row, i) => i === index ? { ...row, moisture: value } : row) })} />
        <RuneBooleanField label="Ignite first cell on play" value={(area.ignitions?.length ?? 0) > 0} onChange={(value) => update({ ...simulation, fires: simulation!.fires!.map((row, i) => i === index ? { ...row, ignitions: value ? [{ col: 0, row: 0 }] : [] } : row) })} />
        <EditorRuneButton label="Remove fire area" variant="button" padding={[0, 6, 0, 6]} run={() => update({ ...simulation, fires: simulation!.fires!.filter((_, i) => i !== index), ...(simulation?.emitters === undefined ? {} : { emitters: simulation.emitters.map((emitter) => emitter.fireAreaId === area.id ? withField(emitter, "fireAreaId", undefined) : emitter) }) })} />
      </RuneView>)}
      <EditorRuneButton label="Add fire area" variant="button" padding={[0, 6, 0, 6]} run={() => update({ ...simulation, fires: [...(simulation?.fires ?? []), { id: id("fire", simulation?.fires ?? []), position: { x: 0, y: 0, z: 0 }, config: { cols: 4, rows: 4, cellSize: 1 }, fuel: "GR2", moisture: "D2L2", ignitions: [] }] })} />
    </RuneView>
    <RuneView gap={5} hidden={!allowFlocks}><RuneLabel size={11} weight={650}>Flock habitats</RuneLabel>
      {(simulation?.habitats ?? []).map((habitat, index) => <RuneView gap={4} padding={4} key={habitat.id}><RuneLabel size={10} color="#a3a3a3">{habitat.id} · {habitat.species}</RuneLabel>
        <RuneSelectField label={`${habitat.id} role`} value={habitat.role} options={[({value:"cosmetic",label:"cosmetic"}), ({value:"gameplay",label:"gameplay"})]} onChange={(value) => update({ ...simulation, habitats: simulation!.habitats!.map((row, i) => i === index ? { ...row, role: value as "cosmetic" | "gameplay" } : row) })} />
        <NumberInput label={`${habitat.id} bird count`} step={1} value={habitat.count} onChange={(count) => update({ ...simulation, habitats: simulation!.habitats!.map((row, i) => i === index ? { ...row, count } : row) })} />
        <NumberInput label={`${habitat.id} radius metres`} value={habitat.radius} onChange={(radius) => update({ ...simulation, habitats: simulation!.habitats!.map((row, i) => i === index ? { ...row, radius } : row) })} />
        {(["x", "y", "z"] as const).map((axis) => <NumberInput key={axis} label={`${habitat.id} ${axis.toUpperCase()} metres`} min={-1e6} value={habitat.position[axis]} onChange={(value) => update({ ...simulation, habitats: simulation!.habitats!.map((row, i) => i === index ? { ...row, position: { ...row.position, [axis]: value } } : row) })} />)}
        <RuneSelectField label={`${habitat.id} route`} value={habitat.routeId ?? ""} options={[({value:"",label:"Stay in habitat"}), ...(session.getState().document.paths.filter((path) => path.points.length > 1).map((path) => ({value:path.id,label:path.label ?? path.id})) ?? [])]} onChange={(value) => update({ ...simulation, habitats: simulation!.habitats!.map((row, i) => i === index ? withField(row, "routeId", value || undefined) : row) })} />
        <EditorRuneButton label="Remove habitat" variant="button" padding={[0, 6, 0, 6]} run={() => update({ ...simulation, habitats: simulation!.habitats!.filter((_, i) => i !== index) })} />
      </RuneView>)}
      <RuneTextField label="Game species" value={species} onChange={(value) => setSpecies(value)} />
      <EditorRuneButton label="Add flock habitat" variant="button" padding={[0, 6, 0, 6]} disabled={!species.trim()} run={() => update({ ...simulation, habitats: [...(simulation?.habitats ?? []), { id: id("habitat", simulation?.habitats ?? []), species: species.trim(), position: { x: 0, y: 4, z: 0 }, radius: 8, count: 8, seed: "authored", role: "cosmetic", steering: { maxSpeed: 4, separationRadius: 1, neighborRadius: 5 } }] })} />
    </RuneView>
    <EditorRuneButton label="Edit complete simulation data" variant="button" padding={[0, 6, 0, 6]} run={() => setAdvanced(JSON.stringify(simulation ?? {}, null, 2))} />
    {advanced !== null ? <RuneView gap={4} padding={4}><RuneField multiline height={210} mono size={11} padding={7} radius={5} fill="#111318" label="Simulation JSON" value={advanced} onChange={(value) => setAdvanced(value)} /><EditorRuneButton label="Apply simulation data" variant="button" padding={[0, 6, 0, 6]} run={() => { try { update(JSON.parse(advanced)); } catch (reason) { setError(String(reason)); } }} /><EditorRuneButton label="Close data editor" variant="button" padding={[0, 6, 0, 6]} run={() => setAdvanced(null)} /></RuneView> : null}
  </RuneView>;
}
