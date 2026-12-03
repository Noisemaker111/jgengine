import * as THREE from "three";

import { animationPhaseOf } from "@jgengine/core/lod/characterLod";
import { hashString } from "@jgengine/core/random/rng";
import {
  crowdClipForSpeed,
  type CrowdMember,
  type CrowdSpeedBands,
} from "./crowdRegistry.draw";

/** How a batch places every member of one character kind. @internal */
export interface CrowdBatchPlacement {
  /** Uniform scale applied to the baked geometry. */
  scale: number;
  /** Translation applied after the member's own pose, so the baked rig stands where its own rig would. */
  offset: THREE.Vector3;
  /** The offset is already scaled by model placement and needs only the member's yaw. */
  offsetAlreadyScaled?: boolean;
  /** Radius of the posed geometry around the placement origin, before member scaling. */
  radius?: number;
}

/** The clip and time offset a batch is playing for one member. @internal */
export interface CrowdPlayback {
  clip: number;
  offset: number;
}

/** Everything one frame of a character batch needs. @internal */
export interface CrowdBatchFrame {
  mesh: THREE.InstancedMesh;
  /** Per-instance clip, time offset and speed; `null` for a static character kind. */
  play: THREE.InstancedBufferAttribute | null;
  /** Drawn members in batch order, already filtered by visibility. */
  members: readonly { id: string; member: CrowdMember }[];
  placement: CrowdBatchPlacement;
  /** Baked clip names in `[idle, walk, run]` order. */
  clips: readonly string[];
  bands?: CrowdSpeedBands | undefined;
  clipIndex: ReadonlyMap<string, number>;
  /** Seconds of batch time, so a member entering mid-clip continues the pose it was holding. */
  time: number;
  /** Per-member playback state, kept across frames; cleared by the caller when the batch unmounts. */
  playback: Map<string, CrowdPlayback>;
  /** Ids written into the compacted instance slots, in draw order. */
  ids: string[];
  /** Conservative radius of a rigid instance around its pose, including placement. */
  boundsPadding?: number | undefined;
}

const scratchMatrix = new THREE.Matrix4();
const scratchOffset = new THREE.Matrix4();
const scratchQuaternion = new THREE.Quaternion();
const scratchPosition = new THREE.Vector3();
const scratchPlacement = new THREE.Vector3();
const scratchScale = new THREE.Vector3();

const WHITE = new THREE.Color(1, 1, 1);
const tints = new Map<string, THREE.Color>();

/** A member's tint as a colour, parsed once per distinct value; white (no change) for none. */
function tintColor(tint: string | undefined): THREE.Color {
  if (tint === undefined) return WHITE;
  let color = tints.get(tint);
  if (color === undefined) {
    color = new THREE.Color(tint);
    tints.set(tint, color);
  }
  return color;
}

/**
 * A stable non-zero time offset for a member with no recorded pose, so a crowd is not in lockstep.
 * @internal
 */
export function poseTimeOffset(id: string): number {
  return (hashString(id) % 1000) / 1000 + 0.05;
}

function sendDrawn(attribute: THREE.BufferAttribute, count: number): void {
  attribute.clearUpdateRanges();
  attribute.addUpdateRange(0, count * attribute.itemSize);
  attribute.needsUpdate = true;
}

/**
 * Writes one frame of instances for a batch and returns how many it drew. Slots are compacted from
 * zero every frame and `ids` is truncated to the drawn range, so a character that left the batch or
 * went out of view never leaves its last matrix or id behind for the next member to inherit.
 * @internal
 */
export function writeCrowdBatch(frame: CrowdBatchFrame): number {
  const { mesh, play, members, placement, clips, bands, clipIndex, time, playback, ids } = frame;
  let count = 0;
  let maxScale = 0;
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const { id, member } of members) {
    if (count >= mesh.instanceMatrix.count) break;
    if (play !== null) {
      const clipName = crowdClipForSpeed(clips, member.speed, bands);
      const clip = clipName === undefined ? 0 : clipIndex.get(clipName) ?? 0;
      let entry = playback.get(id);
      if (entry === undefined || entry.clip !== clip) {
        // Hand the batch the pose the rig was holding, so the swap continues the same gait instead
        // of restarting the clip at a different phase.
        const phase = animationPhaseOf(id);
        entry = { clip, offset: phase !== undefined && phase.clip === clipName ? phase.time - time : poseTimeOffset(id) };
        playback.set(id, entry);
      }
      play.setXYZ(count, entry.clip, entry.offset, 1);
    }
    scratchQuaternion.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, member.rotationY);
    scratchPosition.set(member.x, member.y, member.z);
    const size = member.size ?? 1;
    const scale = placement.scale * size;
    maxScale = Math.max(maxScale, Math.abs(scale));
    if (placement.offsetAlreadyScaled === true) {
      scratchPosition.add(scratchPlacement.copy(placement.offset).multiplyScalar(size).applyQuaternion(scratchQuaternion));
    }
    scratchMatrix.compose(scratchPosition, scratchQuaternion, scratchScale.setScalar(scale));
    if (placement.offsetAlreadyScaled !== true) scratchMatrix.multiply(scratchOffset.makeTranslation(placement.offset.x, placement.offset.y, placement.offset.z));
    mesh.setMatrixAt(count, scratchMatrix);
    if (mesh.instanceColor !== null) mesh.setColorAt(count, tintColor(member.tint));
    ids[count] = id;
    minX = Math.min(minX, member.x); maxX = Math.max(maxX, member.x);
    minY = Math.min(minY, member.y); maxY = Math.max(maxY, member.y);
    minZ = Math.min(minZ, member.z); maxZ = Math.max(maxZ, member.z);
    count += 1;
  }
  ids.length = count;
  mesh.count = count;
  // Only the drawn slots go to the GPU, and nothing when none are drawn: the rest of the buffer is
  // never read, and a full upload per batch per frame costs whatever the capacity is.
  if (count > 0) {
    sendDrawn(mesh.instanceMatrix, count);
    if (mesh.instanceColor !== null) sendDrawn(mesh.instanceColor, count);
    if (play !== null) sendDrawn(play, count);
    // One batch spans every drawn member, so its cull sphere has to follow them; three cannot cull
    // an InstancedMesh per instance.
    const sphere = mesh.boundingSphere ?? (mesh.boundingSphere = new THREE.Sphere());
    sphere.center.set((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2);
    const radius = frame.boundsPadding ?? (placement.radius === undefined ? placement.scale * 1.2 : placement.radius * maxScale);
    sphere.radius = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) / 2 + radius;
  }
  return count;
}
