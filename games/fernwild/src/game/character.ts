import type { GameContext } from "@jgengine/core/runtime/gameContext";
import { perContext } from "@jgengine/core/runtime/perContext";
import { markersOfKind } from "@jgengine/core/world/authoredSpawn";

import { editorLayers } from "../editorLayers";

/**
 * The creator's chassis: four android frames, each a look on the technician model. Each rides one of
 * Quaternius' modular figures for its rig and clips, re-surfaced and fitted out as a machine (android.ts).
 */
export const BODIES = [
  { id: "man-1", label: "Chassis 1", sex: "male", model: "quaternius-modular-men/Astronaut" },
  { id: "man-2", label: "Chassis 2", sex: "male", model: "quaternius-modular-men/SWAT" },
  { id: "woman-1", label: "Chassis 3", sex: "female", model: "quaternius-modular-women/Sci_Fi_Character" },
  { id: "woman-2", label: "Chassis 4", sex: "female", model: "quaternius-modular-women/Soldier" },
] as const;

export type BodyId = (typeof BODIES)[number]["id"];

/** The height slider, as a share of the chassis' own height. */
export const HEIGHT = { min: 0.9, max: 1.1 } as const;

export const NAME_LIMIT = 24;

/** How hard a start region is, as the spawn screen says it: danger rises with distance from the south beach. */
export type RegionDifficulty = "Easy" | "Medium" | "Hard";

/** Metres from the south beach where Medium and then Hard begin. */
const MEDIUM_FROM = 1000;
const HARD_FROM = 2000;

export interface StartRegion {
  id: string;
  label: string;
  position: readonly [number, number, number];
  rotationY: number;
  difficulty: RegionDifficulty;
}

/**
 * The spawn regions on the spawn screen: every player_spawn marker in editor.scene.json, the first
 * being the south beach the island's danger is measured from (the herds' level cap uses the same distance).
 */
export const START_REGIONS: readonly StartRegion[] = (() => {
  const markers = markersOfKind(editorLayers, "player_spawn");
  const home = markers[0];
  return markers.map((marker, index) => {
    const metres = home === undefined ? 0 : Math.hypot(marker.position.x - home.position.x, marker.position.z - home.position.z);
    return {
      id: marker.id,
      label: marker.label ?? `Region ${index + 1}`,
      position: [marker.position.x, marker.position.y, marker.position.z] as const,
      rotationY: marker.rotationY ?? 0,
      difficulty: metres < MEDIUM_FROM ? "Easy" : metres < HARD_FROM ? "Medium" : "Hard",
    };
  });
})();

/** What the creator made: shown as the technician's chassis, kept in the save. */
export interface TechnicianLook {
  name: string;
  body: BodyId;
  height: number;
  region: string;
}

export const DEFAULT_LOOK: TechnicianLook = { name: "Technician", body: "man-1", height: 1, region: START_REGIONS[0]?.id ?? "player_spawn" };

const made = perContext((_ctx: GameContext): { look: TechnicianLook } => ({ look: { ...DEFAULT_LOOK } }));

export function technicianLook(ctx: GameContext): TechnicianLook {
  return made(ctx).look;
}

export function startRegion(id: string): StartRegion | undefined {
  return START_REGIONS.find((region) => region.id === id);
}

/** What a creator command or an old save may carry: any field, of any type. */
export type LookInput = Partial<Record<keyof TechnicianLook, unknown>>;

/** A creator choice made safe: a known chassis and region, a height on the slider, a name trimmed to fit. */
export function cleanLook(input: LookInput): TechnicianLook {
  const name = typeof input.name === "string" ? input.name.trim().slice(0, NAME_LIMIT) : "";
  const height = typeof input.height === "number" && Number.isFinite(input.height) ? Math.min(HEIGHT.max, Math.max(HEIGHT.min, input.height)) : 1;
  return {
    name: name === "" ? DEFAULT_LOOK.name : name,
    body: BODIES.find((body) => body.id === input.body)?.id ?? DEFAULT_LOOK.body,
    height: Math.round(height * 100) / 100,
    region: START_REGIONS.find((region) => region.id === input.region)?.id ?? DEFAULT_LOOK.region,
  };
}

/** Draw the technician as made: the chassis as its look, the height as its size, and rebuild in the chosen region. */
function showLook(ctx: GameContext, look: TechnicianLook): void {
  const id = ctx.player.userId;
  ctx.scene.entity.update(id, { look: look.body, size: look.height });
  const region = startRegion(look.region);
  if (region === undefined) return;
  const [x, , z] = region.position;
  ctx.scene.entity.setSpawnPose(id, { position: [x, ctx.world.groundHeightAt(x, z), z], rotationY: region.rotationY });
}

/** Make the technician and boot it in the chosen region, facing inland as the marker does. */
export function createTechnician(ctx: GameContext, input: LookInput): TechnicianLook {
  const look = cleanLook(input);
  made(ctx).look = look;
  showLook(ctx, look);
  ctx.scene.entity.resetToSpawn(ctx.player.userId);
  const me = ctx.scene.entity.get(ctx.player.userId);
  if (me !== null) ctx.camera.turnTo(me.rotationY);
  ctx.touch();
  return look;
}

/** The teaching area of the Technician's path: the beach of the region it booted in. */
export function startArea(ctx: GameContext): { center: readonly [number, number]; radius: number; label: string } {
  const region = startRegion(technicianLook(ctx).region) ?? START_REGIONS[0];
  const [x, , z] = region?.position ?? [0, 0, 0];
  return { center: [x, z], radius: 260, label: "the beach" };
}

export function characterSave(ctx: GameContext) {
  return {
    key: "fernwild.character",
    snapshot: (): TechnicianLook => ({ ...technicianLook(ctx) }),
    hydrate: (data: LookInput) => {
      const look = cleanLook(data);
      made(ctx).look = look;
      showLook(ctx, look);
    },
  };
}

export function resetCharacter(ctx: GameContext): void {
  made(ctx).look = { ...DEFAULT_LOOK };
}
