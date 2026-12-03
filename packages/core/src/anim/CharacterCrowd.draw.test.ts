import { describe, expect, test } from "bun:test";
import * as THREE from "three";

import type { ModelConfig } from "@jgengine/core/game/playableGame";
import type { MaterialAsset } from "@jgengine/core/material/materialAsset";
import { createPointerService, POINTER_ENTITY_INSTANCES_KEY, POINTER_OBJECT_KEY } from "@jgengine/core/input/pointerService.draw";

import { crowdSlotSource } from "./CharacterCrowd.draw";
import { crowdRaycast } from "./crowdRaycast.draw";
import { crowdEligible } from "./crowdRegistry.draw";
import { bakeSkinnedCrowd, createCrowdUniforms } from "./SkinnedInstances.draw";

/** A two-slot body like a Quaternius guest: one shirt, one skin, each its own material and part. */
function body(): { scene: THREE.Group; shirt: THREE.MeshStandardMaterial; skin: THREE.MeshStandardMaterial } {
  const shirt = new THREE.MeshStandardMaterial({ color: "#ffffff" });
  shirt.name = "Shirt";
  const skin = new THREE.MeshStandardMaterial({ color: "#ffffff" });
  skin.name = "Skin";
  const scene = new THREE.Group();
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.7, 0.3), shirt);
  torso.name = "Torso";
  torso.position.y = 1.1;
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.15, 8, 6), skin);
  head.name = "Head";
  head.position.y = 1.65;
  scene.add(torso, head);
  return { scene, shirt, skin };
}

const paint = (id: string, color: string): MaterialAsset => ({
  schemaVersion: 1,
  id,
  name: id,
  family: "standard",
  capabilities: ["pbr"],
  surface: { color, roughness: 0.85, metalness: 0 },
});

/** The park's palette-shirt guest: per-slot assignments and no whole-model override. */
const guest: ModelConfig = {
  url: "guest.glb",
  materialAssets: [paint("guest.Shirt", "#ef7059"), paint("guest.Skin", "#f1c9a0")],
  materialAssignments: [
    { materialId: "guest.Shirt", selector: { slot: "Shirt" } },
    { materialId: "guest.Skin", selector: { slot: "Skin" } },
  ],
};

describe("crowdSlotSource", () => {
  test("the crowd bake draws a guest in the palette its own rig paints, one draw per slot", () => {
    expect(crowdEligible(guest)).toBe(true);
    const { scene, shirt, skin } = body();
    const assigned = crowdSlotSource(scene, guest);
    const baked = bakeSkinnedCrowd({ scene: assigned.scene, animations: [] });
    const colors = baked.materials.map((material) => `#${(material as THREE.MeshStandardMaterial).color.getHexString()}`).sort();
    expect(colors).toEqual(["#ef7059", "#f1c9a0"]);
    expect(baked.geometry.groups).toHaveLength(2);
    // The loaded rig other entities clone from keeps its own materials.
    expect(shirt.color.getHexString()).toBe("ffffff");
    expect(skin.color.getHexString()).toBe("ffffff");
    expect((scene.children[0] as THREE.Mesh).material).toBe(shirt);
    expect(assigned.materials).toHaveLength(2);
    for (const material of assigned.materials) material.dispose();
    baked.dispose();
  });

  test("an assignment naming a slot the rig lacks throws, so the kind stays on its own rig", () => {
    const { scene } = body();
    const missing: ModelConfig = { ...guest, materialAssignments: [{ materialId: "guest.Shirt", selector: { slot: "Vest" } }] };
    expect(() => crowdSlotSource(scene, missing)).toThrow();
  });
});

test("an animated instance hits its interpolated material groups, not its bind pose or its unused slots", () => {
  const { scene: rig, shirt, skin } = body();
  const clip = new THREE.AnimationClip("Walk", 1, [
    new THREE.VectorKeyframeTrack("Head.position", [0, 1], [0, 1.65, 0, 0, 5.65, 0]),
  ]);
  const baked = bakeSkinnedCrowd({ scene: rig, animations: [clip] }, { fps: 2, once: ["Walk"] });
  const frames = new THREE.InstancedBufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1]), 3);
  baked.geometry.setAttribute("crowdPlay", frames);
  const uniforms = createCrowdUniforms(baked);
  uniforms.crowdTime.value = 0.75;
  const batch = new THREE.InstancedMesh(baked.geometry, [shirt, skin], 2);
  batch.setMatrixAt(0, new THREE.Matrix4().makeTranslation(0, 0, 4));
  batch.setMatrixAt(1, new THREE.Matrix4().makeTranslation(0, 0, 2));
  batch.userData[POINTER_ENTITY_INSTANCES_KEY] = ["near", "far"];
  crowdRaycast(batch, [shirt, skin], baked, uniforms);
  const scene = new THREE.Scene();
  scene.add(batch);
  scene.updateMatrixWorld(true);
  const raycaster = new THREE.Raycaster(new THREE.Vector3(0, 4.65, 10), new THREE.Vector3(0, 0, -1));
  const [near] = raycaster.intersectObject(batch);
  expect(near).toMatchObject({ instanceId: 0, face: { materialIndex: 1 } });
  expect(near?.point.z).toBeCloseTo(4.15, 5);
  expect(near?.distance).toBeCloseTo(5.85, 5);
  expect(near?.uv).toBeDefined();
  raycaster.ray.origin.y = 1.65;
  expect(raycaster.intersectObject(batch)).toHaveLength(0);
  uniforms.crowdTime.value = 0;
  expect(raycaster.intersectObject(batch)[0]?.instanceId).toBe(0);
  raycaster.ray.origin.y = 4.65;
  expect(raycaster.intersectObject(batch)).toHaveLength(0);
  uniforms.crowdTime.value = 0.75;

  const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
  camera.position.set(0, 4.65, 10);
  camera.updateMatrixWorld();
  const pointer = createPointerService();
  pointer.bind({ camera, scene, width: 500, height: 500 });
  expect(pointer.worldHitCenter()).toMatchObject({ entity: "near", instanceId: 0 });

  const awning = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
  awning.position.set(0, 4.65, 6);
  awning.userData[POINTER_OBJECT_KEY] = "awning";
  scene.add(awning);
  scene.updateMatrixWorld(true);
  expect(pointer.worldHitCenter()).toMatchObject({ entity: null, object: "awning" });
  scene.remove(awning);
  batch.count = 0;
  expect(pointer.worldHitCenter()).toBeNull();
  baked.dispose();
});
