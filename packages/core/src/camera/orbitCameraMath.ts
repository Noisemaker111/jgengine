import type { CameraFollowState } from "@jgengine/core/camera/cameraConfig";
import type { Xyz } from "@jgengine/core/math/xyz";
/** Horizontal facing derived from an orbit camera orbiting a target on the XZ plane.
 * @internal
 */
export function orbitYawFromCamera(
  cameraX: number,
  cameraZ: number,
  targetX: number,
  targetZ: number,
): number {
  const dx = targetX - cameraX;
  const dz = targetZ - cameraZ;
  return Math.atan2(dx, dz);
}

/** Elevation the camera looks along (radians): negative = aiming down, positive = aiming up, 0 = level. Feeds aim.pitch so vertical aim tracks the camera.
 * @internal
 */
export function cameraLookPitch(camera: Xyz, target: Xyz): number {
  const horizontal = Math.hypot(target.x - camera.x, target.z - camera.z);
  return Math.atan2(target.y - camera.y, horizontal);
}

/** Orbit camera tuning: distance limits, target height, initial pose, smoothing, pitch clamp and collision. */
export interface OrbitCameraConfig {
  minDistance?: number;
  maxDistance?: number;
  targetHeight?: number;
  initialDistance?: number;
  initialHeight?: number;
  /** Initial horizontal facing of the boom (radians): 0 = camera behind on -Z, PI = camera on +Z. Seeds the rig when set; unset keeps the legacy -Z placement. */
  initialYaw?: number;
  /** Initial boom elevation (radians): 0 = level, positive = camera above the target looking down. Seeds the rig when set; unset derives elevation from `initialHeight`/`initialDistance`. */
  initialPitch?: number;
  /** Signed boom-elevation clamp `[min, max]` (radians): min < 0 dips below the target, max > 0 rises overhead. Maps onto `minPolarAngle`/`maxPolarAngle` (polar = PI/2 − pitch); explicit polar fields win. */
  pitchClamp?: readonly [number, number];
  /** Extra offset applied on top of entity position for the orbit target. */
  targetOffset?: Partial<Xyz>;
  /** Keep orbit radius locked while the follow target moves. */
  followLock?: boolean;
  /** When false, orbit target stays fixed (cinematic / debug). Default true. */
  followEnabled?: boolean;
  /** Orbit drag sensitivity (lower = smoother). Default OrbitControls is 1. */
  rotateSpeed?: number;
  zoomSpeed?: number;
  /** Inertia decay while orbiting (lower = longer coast). */
  dampingFactor?: number;
  /** Exponential smoothing when the follow target moves. Higher = snappier. */
  targetSmoothing?: number;
  /** Faster target follow while orbiting (defaults to ~1.8× targetSmoothing). */
  dragTargetSmoothing?: number;
  /** Exponential smoothing when re-locking orbit distance. */
  distanceSmoothing?: number;
  /**
   * A target that lands farther than this from where the camera is following (a teleport, a respawn) is cut to at
   * once, the camera keeping its offset, instead of glided to across the map. Default 30 world units.
   */
  snapDistance?: number;
  /** Vertical clamp (three.js polar angle, radians): 0 = top-down over the head, PI/2 = level, >PI/2 = look up from below the target. Widen to allow top-down or vertical aim; leave unset for the standard chase feel. */
  minPolarAngle?: number;
  maxPolarAngle?: number;
  /** Spring-arm collision: raycast target→camera each frame and pull the boom in past occluders (walls, terrain) so the camera never clips inside geometry. */
  collision?: OrbitCollisionConfig;
}

/** Spring-arm occlusion config for the orbit rig. */
export interface OrbitCollisionConfig {
  /** Enable the pull-in raycast. Default false (unchanged chase camera). */
  enabled?: boolean;
  /** Gap kept between the camera and the hit surface, world units. Default 0.35. */
  padding?: number;
  /** Ignore hits closer than this to the target — the player's own body. Default 1.2. */
  minTargetDistance?: number;
}

/** An {@link OrbitCollisionConfig} with every field resolved to a concrete value. */
export interface ResolvedOrbitCollision {
  enabled: boolean;
  padding: number;
  minTargetDistance: number;
}

/** Fully resolved shell config after merging with DEFAULT_ORBIT_CAMERA. */
export interface ResolvedOrbitCameraConfig {
  minDistance: number;
  maxDistance: number;
  targetHeight: number;
  initialDistance: number;
  initialHeight: number;
  initialYaw?: number;
  initialPitch?: number;
  targetOffset?: Partial<Xyz>;
  followLock: boolean;
  followEnabled: boolean;
  rotateSpeed: number;
  zoomSpeed: number;
  dampingFactor: number;
  targetSmoothing: number;
  dragTargetSmoothing: number;
  distanceSmoothing: number;
  snapDistance: number;
  minPolarAngle: number;
  maxPolarAngle: number;
  collision: ResolvedOrbitCollision;
}

/** Orbit camera config with the engine defaults. */
export const DEFAULT_ORBIT_CAMERA: ResolvedOrbitCameraConfig = {
  minDistance: 4,
  maxDistance: 28,
  targetHeight: 1.2,
  initialDistance: 7,
  initialHeight: 2.4,
  followLock: true,
  followEnabled: true,
  rotateSpeed: 0.22,
  zoomSpeed: 0.45,
  dampingFactor: 0.035,
  targetSmoothing: 8,
  dragTargetSmoothing: 11,
  distanceSmoothing: 5,
  snapDistance: 30,
  minPolarAngle: 0.12,
  maxPolarAngle: Math.PI / 2.05,
  collision: { enabled: false, padding: 0.35, minTargetDistance: 1.2 },
};

/** Run simulation/movement before orbit follow so poses are current. */
export const GAME_SIM_FRAME_PRIORITY = 0;
/** Orbit follow reads the latest entity pose after GAME_SIM_FRAME_PRIORITY. */
export const ORBIT_CAMERA_FRAME_PRIORITY = -1;

/** Per-frame orbit follow state: smoothed target, camera position and the locked boom distance. */
export interface OrbitFollowRuntimeState {
  target: Xyz;
  camera: Xyz;
  lockedDistance: number | null;
}

/**
 * Re-seat the boom when the orbit config changes under a running camera: a runtime rig override that brings
 * its own `initialDistance` (a pull-back while riding a carrier, a close-in for a cutscene) moves the held
 * distance there, and every change keeps the held distance inside the new min/max. Same config, same state.
 * @internal
 */
export function orbitReframe(
  state: OrbitFollowRuntimeState,
  before: Pick<ResolvedOrbitCameraConfig, "initialDistance">,
  after: Pick<ResolvedOrbitCameraConfig, "initialDistance" | "minDistance" | "maxDistance">,
): OrbitFollowRuntimeState {
  const held = after.initialDistance !== before.initialDistance ? after.initialDistance : state.lockedDistance;
  if (held === null) return state;
  const lockedDistance = Math.min(after.maxDistance, Math.max(after.minDistance, held));
  return lockedDistance === state.lockedDistance ? state : { ...state, lockedDistance };
}

/**
 * Cut an orbit camera to `target` and swing it round onto a heading (the {@link orbitYawFromCamera}
 * convention), keeping its distance and height above the target: what `ctx.camera.turnTo` does to the
 * third-person camera after a teleport. The target is where the followed body is now, so the turn never
 * swings round the spot it left.
 * @internal
 */
export function orbitTurnTo(state: OrbitFollowRuntimeState, yaw: number, target: Xyz): OrbitFollowRuntimeState {
  const horizontal = Math.hypot(state.camera.x - state.target.x, state.camera.z - state.target.z);
  const height = state.camera.y - state.target.y;
  return {
    ...state,
    target: { x: target.x, y: target.y, z: target.z },
    camera: { x: target.x - horizontal * Math.sin(yaw), y: target.y + height, z: target.z - horizontal * Math.cos(yaw) },
  };
}

/** Frame-rate independent exponential smoothing factor in [0, 1].
 * @internal
 */
export function smoothBlend(deltaSeconds: number, speed: number): number {
  return 1 - Math.exp(-speed * deltaSeconds);
}

/** @internal */
export function resolveOrbitCameraConfig(patch?: Partial<OrbitCameraConfig>): ResolvedOrbitCameraConfig {
  const resolved: ResolvedOrbitCameraConfig = {
    ...DEFAULT_ORBIT_CAMERA,
    ...patch,
    collision: { ...DEFAULT_ORBIT_CAMERA.collision, ...patch?.collision },
  };
  if (patch?.pitchClamp !== undefined) {
    const [minPitch, maxPitch] = patch.pitchClamp;
    resolved.minPolarAngle = patch.minPolarAngle ?? Math.PI / 2 - maxPitch;
    resolved.maxPolarAngle = patch.maxPolarAngle ?? Math.PI / 2 - minPitch;
  }
  return resolved;
}

/**
 * FOV that keeps a target's on-screen size constant as the spring-arm pulls the
 * camera in. Widens the base FOV by the desired/pulled distance ratio; a no-op
 * (returns the base) whenever the camera sits at or beyond its desired distance.
  * @internal
  */
export function compensatedFov(baseFovDegrees: number, desiredDistance: number, pulledDistance: number): number {
  if (pulledDistance <= 0 || desiredDistance <= 0 || pulledDistance >= desiredDistance) {
    return baseFovDegrees;
  }
  const half = (baseFovDegrees * Math.PI) / 360;
  const widened = 2 * Math.atan(Math.tan(half) * (desiredDistance / pulledDistance));
  return Math.min((widened * 180) / Math.PI, 170);
}

/** @internal */
export function resolveTargetSmoothing(config: ResolvedOrbitCameraConfig, dragging: boolean): number {
  if (dragging) {
    return config.dragTargetSmoothing;
  }
  return config.targetSmoothing;
}

/** @internal */
export function resolveFollowTargetFromPosition(
  position: readonly [number, number, number],
  config: Pick<ResolvedOrbitCameraConfig, "targetHeight" | "targetOffset">,
): Xyz {
  const offset = config.targetOffset;
  return {
    x: position[0] + (offset?.x ?? 0),
    y: position[1] + config.targetHeight + (offset?.y ?? 0),
    z: position[2] + (offset?.z ?? 0),
  };
}

/** @internal */
export function lerpVec3(from: Xyz, to: Xyz, blend: number): Xyz {
  return {
    x: from.x + (to.x - from.x) * blend,
    y: from.y + (to.y - from.y) * blend,
    z: from.z + (to.z - from.z) * blend,
  };
}

/** @internal */
function distanceBetween(a: Xyz, b: Xyz): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/** @internal */
export function seedOrbitFollowState(input: {
  entityPosition: readonly [number, number, number];
  config: Pick<
    ResolvedOrbitCameraConfig,
    "targetHeight" | "targetOffset" | "initialDistance" | "initialHeight" | "initialYaw" | "initialPitch"
  >;
}): OrbitFollowRuntimeState {
  const target = resolveFollowTargetFromPosition(input.entityPosition, input.config);
  const { initialDistance, initialYaw, initialPitch } = input.config;
  if (initialYaw !== undefined || initialPitch !== undefined) {
    const yaw = initialYaw ?? 0;
    const pitch =
      initialPitch ?? Math.atan2(input.config.initialHeight - input.config.targetHeight, initialDistance);
    const horizontal = initialDistance * Math.cos(pitch);
    return {
      target,
      camera: {
        x: target.x - horizontal * Math.sin(yaw),
        y: target.y + initialDistance * Math.sin(pitch),
        z: target.z - horizontal * Math.cos(yaw),
      },
      lockedDistance: initialDistance,
    };
  }
  return {
    target,
    camera: {
      x: target.x,
      y: input.config.initialHeight,
      z: target.z - input.config.initialDistance,
    },
    lockedDistance: input.config.initialDistance,
  };
}

/**
 * Pure orbit follow step — smooth target tracking, camera carries target delta
 * (OrbitControls alone keeps camera fixed when only target moves), optional
 * distance lock. Call each frame before OrbitControls.update() in the shell.
  * @internal
  */
export function orbitFollowStep(input: {
  state: OrbitFollowRuntimeState;
  desiredTarget: Xyz;
  deltaSeconds: number;
  config: ResolvedOrbitCameraConfig;
  dragging: boolean;
}): OrbitFollowRuntimeState & { distance: number } {
  const target = { ...input.state.target };
  const camera = { ...input.state.camera };
  let lockedDistance = input.state.lockedDistance;

  const followEnabled = input.config.followEnabled !== false;
  const desiredTarget = followEnabled ? input.desiredTarget : target;

  const previousTarget = { ...target };
  // A jump past snapDistance is a teleport: cut straight there rather than sweep across everything between.
  const jumped = distanceBetween(target, desiredTarget) > input.config.snapDistance;
  const targetBlend = jumped ? 1 : smoothBlend(input.deltaSeconds, resolveTargetSmoothing(input.config, input.dragging));
  const lerpedTarget = lerpVec3(target, desiredTarget, targetBlend);
  target.x = lerpedTarget.x;
  target.y = lerpedTarget.y;
  target.z = lerpedTarget.z;

  // OrbitControls preserves camera world position when only the target moves.
  camera.x += target.x - previousTarget.x;
  camera.y += target.y - previousTarget.y;
  camera.z += target.z - previousTarget.z;

  const followLock = input.config.followLock !== false;
  if (followLock && !input.dragging && lockedDistance !== null) {
    const currentDistance = distanceBetween(camera, target);
    if (currentDistance > 0.0001) {
      const scale = lockedDistance / currentDistance;
      const idealCamera: Xyz = {
        x: target.x + (camera.x - target.x) * scale,
        y: target.y + (camera.y - target.y) * scale,
        z: target.z + (camera.z - target.z) * scale,
      };
      const distanceBlend = smoothBlend(input.deltaSeconds, input.config.distanceSmoothing);
      const smoothedCamera = lerpVec3(camera, idealCamera, distanceBlend);
      camera.x = smoothedCamera.x;
      camera.y = smoothedCamera.y;
      camera.z = smoothedCamera.z;
    }
  }

  if (!input.dragging) {
    lockedDistance = distanceBetween(camera, target);
  }

  return { target, camera, lockedDistance, distance: distanceBetween(camera, target) };
}

/** @deprecated Use orbitFollowStep — kept for older call sites.
 * @internal
 */
export function cameraFollowStep(input: {
  camera: Xyz;
  target: Xyz;
  previousTarget: Xyz | null;
  lockedDistance: number | null;
}): CameraFollowState {
  const state: OrbitFollowRuntimeState = {
    target: input.previousTarget ?? input.target,
    camera: input.camera,
    lockedDistance: input.lockedDistance,
  };
  const stepped = orbitFollowStep({
    state,
    desiredTarget: input.target,
    deltaSeconds: 1,
    config: { ...DEFAULT_ORBIT_CAMERA, targetSmoothing: 1000, distanceSmoothing: 1000 },
    dragging: false,
  });
  return { entityId: "", target: stepped.target, camera: stepped.camera, distance: stepped.distance };
}