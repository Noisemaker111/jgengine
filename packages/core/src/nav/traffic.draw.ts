import * as THREE from "three";

import { crowdBatchDraw } from "../anim/CharacterCrowd.draw";
import { crowdEligible, crowdKindOf, crowdTintOf, type CrowdMember } from "../anim/crowdRegistry.draw";
import type { EngineDraw } from "../frame/engineLoop.draw";
import type { ModelConfig } from "../game/playableGame";
import { culledByDistance } from "../visibility/distance";
import { MEASURED_RENDER_SPHERE_MARGIN } from "../visibility/measuredBounds";
import { DEFAULT_CULLING_SETTINGS, type CullingSettings } from "../visibility/settings";
import type { Traffic, TrafficCarView } from "./traffic";

/** Stable model palette and game-owned presentation policies for {@link createTrafficDraw}. */
export interface TrafficDrawOptions {
  /**
   * Rigid, clipless models with positive finite placement scales and without vertex colors,
   * reflected meshes, or imported instances.
   * Paint-only variants with the same placement share a batch. Batches do not inherit per-mesh
   * shader hooks, including the regular model's optional surface-detail shader.
   */
  models: readonly ModelConfig[];
  /** The live simulation, or null before setup and after disposal. May change when the world reloads. */
  getTraffic(): Pick<Traffic, "forEachCar"> | null;
  /** Index in models, typically chosen from the car's stable variant. */
  modelIndex(car: Readonly<TrafficCarView>): number;
  /** Maximum simultaneous visible instances in each shared batch, not the total across batches. */
  capacityPerKind: number;
  /** Override the lane pose's height with the ground used by the game-owned vehicle rig. */
  groundHeightAt?(x: number, z: number): number;
  /** True when the game is already presenting this car through its own entity. */
  ownsCar?(id: string): boolean;
  /** Live culling settings, normally from useRenderCullingSettings inside the shell's world overlay. */
  culling?(): CullingSettings;
}

/** Readiness of one selected model's shared batch. Failed models need a game-owned fallback. */
export type TrafficDrawStatus =
  | { readonly state: "unmounted" | "loading" }
  | { readonly state: "ready"; readonly capacity: number }
  | { readonly state: "failed"; readonly error: unknown };

/** Outcome of the most recent draw update, separate from simulation and vehicle ownership. */
export interface TrafficDrawCounts {
  drawn: number;
  owned: number;
  culled: number;
  /** Visible cars past their ready batch's capacity; earlier cars in Traffic's traversal get slots. */
  overflow: number;
  /** Cars with missing, still-loading or failed models. */
  unavailable: number;
}

/** An entity-free traffic layer to mount through the game's world draw. */
export interface TrafficDraw extends EngineDraw {
  /** Model readiness by palette index; undefined for an index outside the palette. */
  status(modelIndex: number): TrafficDrawStatus | undefined;
  /** Snapshot of the most recent update, including any overflow or unavailable cars. */
  counts(): Readonly<TrafficDrawCounts>;
  /** Visit IDs omitted in the last draw due to capacity or unavailable models, for a game-owned fallback. */
  forEachOmitted(visit: (id: string, reason: "overflow" | "unavailable") => void): void;
}

type Slot = { id: string; member: CrowdMember };

/**
 * Renders a Traffic fleet through the shared rigid crowd batches without scene entities. Pointer
 * hits carry the simulation car ID; selection, possession, collision and materialization remain
 * game policy. A car handed to an entity should keep the same ID and be excluded via ownsCar.
 */
export function createTrafficDraw(options: TrafficDrawOptions): TrafficDraw {
  const { models, capacityPerKind } = options;
  if (!Number.isSafeInteger(capacityPerKind) || capacityPerKind <= 0) {
    throw new RangeError("Traffic draw capacityPerKind must be a positive safe integer");
  }
  const byKind = new Map<string, {
    kind: string;
    model: ModelConfig;
    draw: EngineDraw | null;
    status: TrafficDrawStatus;
    radius: number;
    offsetY: number;
    count: number;
    slots: Slot[];
    members: Slot[];
  }>();
  const palette = models.map((model) => {
    const { url } = model;
    const tint = crowdTintOf(model);
    if (!crowdEligible(model)) {
      return { tint, batch: null, status: { state: "failed", error: new Error(`Traffic model "${url}" is not crowd-eligible`) } as const };
    }
    const { dims, y } = model;
    if (!Number.isFinite(y ?? 0) || (dims !== undefined && (model.anchor ?? "center") === "center"
      && ![dims.minY, dims.center.x, dims.center.z].every(Number.isFinite))) {
      return { tint, batch: null, status: { state: "failed", error: new Error(`Traffic model "${url}" has nonfinite placement offsets`) } as const };
    }
    const kind = JSON.stringify([crowdKindOf(model), model.targetHeight === undefined, model.anchor, dims, y, model.shadows]);
    let batch = byKind.get(kind);
    if (batch === undefined) {
      batch = {
        kind,
        model,
        draw: null,
        status: { state: "unmounted" },
        radius: 0,
        offsetY: 0,
        count: 0,
        slots: [],
        members: [],
      };
      byKind.set(kind, batch);
    }
    return { tint, batch };
  });
  const batches = [...byKind.values()];
  const viewProjection = new THREE.Matrix4();
  const frustum = new THREE.Frustum();
  const bounds = new THREE.Sphere();
  const eye = new THREE.Vector3();
  const visibleFrames = new Map<string, number>();
  const overflowIds: string[] = [];
  const unavailableIds: string[] = [];
  let frame = 0;
  let culling = DEFAULT_CULLING_SETTINGS;
  const forgetUnseen = (stamp: number, id: string) => {
    if (stamp !== frame) visibleFrames.delete(id);
  };
  const counts = { drawn: 0, owned: 0, culled: 0, overflow: 0, unavailable: 0 };
  const visit = (car: Readonly<TrafficCarView>) => {
    if (options.ownsCar?.(car.id) === true) {
      counts.owned += 1;
      return;
    }
    const look = palette[options.modelIndex(car)];
    if (look === undefined || look.batch === null || look.batch.status.state !== "ready") {
      counts.unavailable += 1;
      unavailableIds.push(car.id);
      return;
    }
    const batch = look.batch;
    const [x, laneY, z] = car.position;
    const y = options.groundHeightAt?.(x, z) ?? laneY;
    const centerY = y + batch.offsetY;
    bounds.center.set(x, centerY, z);
    bounds.radius = batch.radius + (visibleFrames.has(car.id) ? culling.hysteresis : 0);
    if (culling.enabled && (
      (culling.frustumCulling && !frustum.intersectsSphere(bounds)) ||
      (culling.distanceCulling && culledByDistance(eye.x, eye.y, eye.z, x, centerY, z, culling.defaultMinRenderDistance, culling.defaultMaxRenderDistance, batch.radius, culling.hysteresis))
    )) {
      counts.culled += 1;
      return;
    }
    visibleFrames.set(car.id, frame);
    const index = batch.count;
    if (index >= capacityPerKind) {
      counts.overflow += 1;
      overflowIds.push(car.id);
      return;
    }
    const slot = batch.slots[index] ?? (batch.slots[index] = { id: "", member: { x: 0, y: 0, z: 0, rotationY: 0, speed: 0 } });
    slot.id = car.id;
    const pose = slot.member;
    pose.x = x;
    pose.y = y;
    pose.z = z;
    pose.rotationY = car.heading;
    pose.tint = look.tint;
    batch.members[index] = slot;
    batch.count += 1;
    counts.drawn += 1;
  };

  return {
    status(index) {
      const entry = palette[index];
      return entry?.batch?.status ?? entry?.status;
    },
    counts: () => ({ ...counts }),
    forEachOmitted(visit) {
      for (const id of overflowIds) visit(id, "overflow");
      for (const id of unavailableIds) visit(id, "unavailable");
    },
    mount(state) {
      for (const batch of batches) {
        if (batch.draw !== null) continue;
        batch.status = { state: "loading" };
        batch.draw = crowdBatchDraw(batch.kind, batch.model, () => null, {
          capacity: capacityPerKind,
          members: batch.members,
          ready(sphere) {
            batch.radius = sphere.radius * MEASURED_RENDER_SPHERE_MARGIN;
            batch.offsetY = sphere.offsetY;
            batch.status = { state: "ready", capacity: capacityPerKind };
          },
          failed(error) {
            batch.status = { state: "failed", error };
          },
        });
        batch.draw.mount?.(state);
      }
    },
    frame(state, delta) {
      frame += 1;
      counts.drawn = counts.owned = counts.culled = counts.overflow = counts.unavailable = 0;
      overflowIds.length = unavailableIds.length = 0;
      for (const batch of batches) batch.count = 0;
      const traffic = options.getTraffic();
      if (traffic != null) {
        culling = options.culling?.() ?? DEFAULT_CULLING_SETTINGS;
        const camera = state.camera;
        camera.updateWorldMatrix(true, false);
        if (culling.enabled) {
          eye.setFromMatrixPosition(camera.matrixWorld);
          if (culling.frustumCulling) {
            viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
            frustum.setFromProjectionMatrix(viewProjection, camera.coordinateSystem, camera.reversedDepth);
          }
        }
        traffic.forEachCar(visit);
      }
      visibleFrames.forEach(forgetUnseen);
      for (const batch of batches) {
        batch.members.length = batch.count;
        batch.draw?.frame?.(state, delta);
      }
    },
    dispose(state) {
      visibleFrames.clear();
      for (const batch of batches) {
        batch.draw?.dispose?.(state);
        batch.draw = null;
        batch.status = { state: "unmounted" };
        batch.members.length = batch.slots.length = 0;
      }
      counts.drawn = counts.owned = counts.culled = counts.overflow = counts.unavailable = 0;
      overflowIds.length = unavailableIds.length = 0;
    },
  };
}
