import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import type { CrowdMember } from "./crowdRegistry.draw";
import { CharacterCrowdRegistry, crowdKindOf, crowdTintOf } from "./crowdRegistry.draw";
import { overrideTargets } from "@jgengine/core/material/materialOverride.draw";
import { poseTimeOffset, writeCrowdBatch, type CrowdPlayback } from "./crowdBatch.draw";
import { createPointerService, POINTER_ENTITY_INSTANCES_KEY, POINTER_OBJECT_KEY } from "@jgengine/core/input/pointerService.draw";

const placement = { scale: 1, offset: new THREE.Vector3(0, 0, 0), radius: Math.sqrt(3) / 2 };
const clips = ["Idle", "Walk", "Run"];
const clipIndex = new Map(clips.map((clip, index) => [clip, index]));

/** One batch of `capacity` slot, exactly as `CrowdBatch` builds it. */
function batch(capacity: number) {
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const mesh = new THREE.InstancedMesh(geometry, new THREE.MeshStandardMaterial(), capacity);
  mesh.count = 0;
  const play = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
  geometry.setAttribute("crowdPlay", play);
  const playback = new Map<string, CrowdPlayback>();
  const ids: string[] = [];
  return {
    mesh,
    play,
    playback,
    ids,
    write(members: readonly { id: string; member: CrowdMember }[], time = 0) {
      return writeCrowdBatch({
        mesh,
        play,
        members,
        placement,
        clips,
        bands: { walk: 0.25, run: 2.6 },
        clipIndex,
        time,
        playback,
        ids,
      });
    },
  };
}

function member(x: number, speed = 0): CrowdMember {
  return { x, y: 0, z: 0, rotationY: 0, speed };
}

/** The world x each drawn instance stands at. */
function drawnX(mesh: THREE.InstancedMesh, count: number): number[] {
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const xs: number[] = [];
  for (let index = 0; index < count; index += 1) {
    mesh.getMatrixAt(index, matrix);
    matrix.decompose(position, quaternion, scale);
    xs.push(Number(position.x.toFixed(3)));
  }
  return xs;
}

describe("a character batch", () => {
  test("draws any number of identical characters from one instance buffer", () => {
    const one = batch(8);
    expect(one.write([{ id: "a", member: member(1) }])).toBe(1);
    expect(one.mesh.count).toBe(1);

    const crowd = batch(8);
    const members = Array.from({ length: 8 }, (_, index) => ({ id: `guest_${index}`, member: member(index) }));
    expect(crowd.write(members)).toBe(8);
    expect(crowd.mesh.count).toBe(8);
    expect(drawnX(crowd.mesh, 8)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(crowd.ids).toEqual(members.map((entry) => entry.id));
  });

  test("a member's own size scales it on top of the kind's placement, so a baby draws small in the batch", () => {
    const pair = batch(2);
    pair.write([
      { id: "adult", member: member(0) },
      { id: "baby", member: { ...member(3), size: 0.25 } },
    ]);
    const matrix = new THREE.Matrix4();
    const scale = new THREE.Vector3();
    const sizes = [0, 1].map((index) => {
      pair.mesh.getMatrixAt(index, matrix);
      matrix.decompose(new THREE.Vector3(), new THREE.Quaternion(), scale);
      return Number(scale.x.toFixed(3));
    });
    expect(sizes).toEqual([1, 0.25]);
  });

  test("gives every member its own clip and time offset, so a crowd is not in lockstep", () => {
    const crowd = batch(4);
    crowd.write([
      { id: "walking", member: member(0, 1.5) },
      { id: "running", member: member(1, 4) },
      { id: "idle", member: member(2, 0) },
    ]);
    expect([0, 1, 2].map((slot) => crowd.play.getX(slot))).toEqual([1, 2, 0]);
    const offsets = [0, 1, 2].map((slot) => crowd.play.getY(slot));
    expect(new Set(offsets.map((offset) => offset.toFixed(4))).size).toBe(3);
    expect(offsets[0]).toBeCloseTo(poseTimeOffset("walking"), 5);
  });

  test("a character leaving compacts the rest instead of leaving its matrix or id behind", () => {
    const crowd = batch(4);
    expect(crowd.write([
      { id: "a", member: member(10) },
      { id: "b", member: member(20) },
      { id: "c", member: member(30) },
    ])).toBe(3);
    expect(drawnX(crowd.mesh, crowd.mesh.count)).toEqual([10, 20, 30]);

    expect(crowd.write([
      { id: "a", member: member(10) },
      { id: "c", member: member(30) },
    ])).toBe(2);
    expect(crowd.mesh.count).toBe(2);
    expect(drawnX(crowd.mesh, crowd.mesh.count)).toEqual([10, 30]);
    expect(crowd.ids).toEqual(["a", "c"]);

    // The survivor takes the freed slot without inheriting the departed member's transform.
    expect(crowd.write([
      { id: "a", member: member(10) },
      { id: "c", member: member(30) },
      { id: "d", member: member(40) },
    ])).toBe(3);
    expect(drawnX(crowd.mesh, crowd.mesh.count)).toEqual([10, 30, 40]);
    expect(crowd.ids).toEqual(["a", "c", "d"]);
  });

  test("an empty batch draws nothing and keeps no ids for picking", () => {
    const crowd = batch(4);
    crowd.write([{ id: "a", member: member(10) }]);
    expect(crowd.write([])).toBe(0);
    expect(crowd.mesh.count).toBe(0);
    expect(crowd.ids).toEqual([]);
  });

  test("sends the GPU only the slots it drew, and nothing for an empty batch", () => {
    const crowd = batch(64);
    crowd.write([{ id: "a", member: member(1) }, { id: "b", member: member(2) }]);
    expect(crowd.mesh.instanceMatrix.updateRanges).toEqual([{ start: 0, count: 2 * 16 }]);
    expect(crowd.play.updateRanges).toEqual([{ start: 0, count: 2 * 3 }]);
    const sent = crowd.mesh.instanceMatrix.version;
    crowd.write([]);
    crowd.write([]);
    expect(crowd.mesh.instanceMatrix.version).toBe(sent);
  });

  test("never draws past its capacity even when the registry hands it more", () => {
    const crowd = batch(2);
    expect(crowd.write([{ id: "a", member: member(1) }, { id: "b", member: member(2) }, { id: "c", member: member(3) }])).toBe(2);
    expect(crowd.ids).toEqual(["a", "b"]);
  });

  test("keeps the cull sphere around the members it drew", () => {
    const crowd = batch(8);
    crowd.write([{ id: "a", member: member(-4) }, { id: "b", member: member(6) }]);
    expect(crowd.mesh.boundingSphere?.center.x).toBeCloseTo(1);
    expect(crowd.mesh.boundingSphere!.radius).toBeGreaterThan(5);
  });
});

describe("one draw per model and material", () => {
  test("identical characters of one model are one batch; a different model is another", () => {
    const registry = new CharacterCrowdRegistry();
    registry.setCapacity("guest-a", 8);
    registry.setCapacity("guest-b", 8);
    expect(registry.claim("a", "guest-a", member(0))).toBe(true);
    expect(registry.claim("b", "guest-a", member(1))).toBe(true);
    expect(registry.claim("c", "guest-b", member(2))).toBe(true);
    const seen: string[] = [];
    registry.forEach("guest-a", (id) => seen.push(id));
    expect(seen).toEqual(["a", "b"]);
    expect(registry.count("guest-b")).toBe(1);
  });

  test("models that differ only in paint colour are one kind, and each member draws its own colour", () => {
    const paint = { roughness: 0.2, materials: ["Paint"] };
    const yellow = { url: "car.glb", material: { ...paint, color: "#f2c14e" } };
    const teal = { url: "car.glb", material: { ...paint, color: "#2fa8b8" } };
    expect(crowdKindOf(yellow)).toBe(crowdKindOf(teal));
    // A different finish, or no paint override at all, still needs its own batch.
    expect(crowdKindOf({ ...teal, material: { ...teal.material, roughness: 0.6 } })).not.toBe(crowdKindOf(teal));
    expect(crowdKindOf({ url: "car.glb", material: paint })).not.toBe(crowdKindOf(teal));
    expect(crowdKindOf({ url: "car.glb" })).not.toBe(crowdKindOf(teal));

    const drawn = batch(4);
    drawn.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(4 * 3), 3);
    drawn.write([{ id: "a", member: { ...member(0), tint: crowdTintOf(yellow) } }, { id: "b", member: { ...member(1), tint: crowdTintOf(teal) } }, { id: "c", member: member(2) }]);
    const color = new THREE.Color();
    expect(drawn.mesh.getColorAt(0, color).getHexString()).toBe(new THREE.Color("#f2c14e").getHexString());
    expect(drawn.mesh.getColorAt(1, color).getHexString()).toBe(new THREE.Color("#2fa8b8").getHexString());
    expect(drawn.mesh.getColorAt(2, color).getHexString()).toBe("ffffff");
    // The yellow car leaving moves the teal one into its slot with its own colour.
    drawn.write([{ id: "b", member: { ...member(1), tint: crowdTintOf(teal) } }]);
    expect(drawn.mesh.getColorAt(0, color).getHexString()).toBe(new THREE.Color("#2fa8b8").getHexString());
  });

  test("an override touches only the materials it names", () => {
    const paint = new THREE.MeshStandardMaterial({ name: "Paint" });
    const glass = new THREE.MeshStandardMaterial({ name: "Glass" });
    expect(overrideTargets(paint, { color: "#fff", materials: ["Paint"] })).toBe(true);
    expect(overrideTargets(glass, { color: "#fff", materials: ["Paint"] })).toBe(false);
    expect(overrideTargets(glass, { color: "#fff" })).toBe(true);
    expect(overrideTargets(new THREE.MeshBasicMaterial({ name: "Paint" }), { color: "#fff", materials: ["Paint"] })).toBe(false);
  });
});

describe("picking a batched character", () => {
  test("ranks hits across different crowd batches and world objects by distance", () => {
    const far = batch(2);
    const near = batch(2);
    far.write([{ id: "far-guest", member: member(0) }]);
    near.write([{ id: "near-guest", member: { ...member(0), z: 2 } }]);
    far.mesh.userData[POINTER_ENTITY_INSTANCES_KEY] = far.ids;
    near.mesh.userData[POINTER_ENTITY_INSTANCES_KEY] = near.ids;
    const scene = new THREE.Scene();
    scene.add(far.mesh, near.mesh);

    const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
    camera.position.z = 10;
    camera.updateMatrixWorld();
    const pointer = createPointerService();
    pointer.bind({ scene, camera, width: 500, height: 500 });
    expect(pointer.worldHitCenter()).toMatchObject({ entity: "near-guest", object: null });

    const shop = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial());
    shop.position.z = 4;
    shop.userData[POINTER_OBJECT_KEY] = "shop";
    scene.add(shop);
    scene.updateMatrixWorld(true);
    expect(pointer.worldHitCenter()).toMatchObject({ entity: null, object: "shop" });

    scene.remove(shop);
    near.write([]);
    expect(pointer.worldHitCenter()).toMatchObject({ entity: "far-guest", object: null });
  });

  test("a hit on an instance resolves to the entity that slot draws", () => {
    const scene = new THREE.Scene();
    const geometry = new THREE.BoxGeometry(1, 1, 1);
    const mesh = new THREE.InstancedMesh(geometry, new THREE.MeshStandardMaterial(), 2);
    const matrix = new THREE.Matrix4();
    mesh.setMatrixAt(0, matrix.makeTranslation(-2, 0, 0));
    mesh.setMatrixAt(1, matrix.makeTranslation(2, 0, 0));
    mesh.count = 2;
    mesh.userData[POINTER_ENTITY_INSTANCES_KEY] = ["left", "right"];
    scene.add(mesh);
    scene.updateMatrixWorld(true);

    const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
    const pointer = createPointerService();
    pointer.bind({ scene, camera, width: 500, height: 500 });
    for (const [x, expected] of [[-2, "left"], [2, "right"]] as const) {
      camera.position.set(x, 0, 10);
      camera.lookAt(x, 0, 0);
      camera.updateMatrixWorld();
      const hit = pointer.worldHitCenter();
      expect(hit?.entity).toBe(expected);
      expect(hit?.object).toBeNull();
    }
  });
});
