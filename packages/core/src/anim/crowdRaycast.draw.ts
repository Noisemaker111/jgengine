import * as THREE from "three";

import { sampleBoneTexture, type BoneTextureSample } from "./boneTexture";
import type { BakedSkinnedCrowd, CrowdUniforms } from "./SkinnedInstances.draw";

/**
 * Raycast the same pose the vertex shader draws, but only for members whose animation bounds
 * the ray crosses. The proxy reuses its positions across queries and never joins the scene.
 * Each weighted vertex lies inside the blended bounds of the two sampled rows: skinning
 * interpolates the endpoint matrices and blends them with nonnegative weights.
 * @internal
 */
export function crowdRaycast(
  mesh: THREE.InstancedMesh,
  materials: THREE.Material | THREE.Material[],
  { geometry, layout, texture, loops }: BakedSkinnedCrowd,
  uniforms: CrowdUniforms,
): THREE.Box3 {
  if (layout === null || texture === null) throw new Error("crowdRaycast requires animated skinning");
  const data = texture.image.data as unknown as Float32Array;
  const positions = geometry.getAttribute("position");
  const indices = geometry.getAttribute("skinIndex");
  const weights = geometry.getAttribute("skinWeight");
  const play = geometry.getAttribute("crowdPlay");
  const vertex = new THREE.Vector3();
  const poseBounds = new THREE.Box3();
  const slotBounds = Array.from({ length: layout.boneCount }, () => new THREE.Box3());
  const referenced: number[] = [];
  const index = geometry.index;
  const seen = new Uint8Array(positions.count);
  for (let i = 0; i < (index?.count ?? positions.count); i += 1) {
    const id = index?.getX(i) ?? i;
    if (seen[id] !== 0) continue;
    seen[id] = 1;
    referenced.push(id);
  }
  let maxWeight = 1;
  for (const i of referenced) {
    vertex.fromBufferAttribute(positions, i);
    let sum = 0;
    for (let c = 0; c < 4; c += 1) {
      const weight = weights.getComponent(i, c);
      if (weight <= 0) continue;
      slotBounds[indices.getComponent(i, c)]!.expandByPoint(vertex);
      sum += weight;
    }
    maxWeight = Math.max(maxWeight, sum);
  }

  const stride = layout.width * 4;
  const matrix = new THREE.Matrix4();
  const scratchBounds = new THREE.Box3();
  const rows = Array.from({ length: layout.height }, (_, row) => {
    const rowBounds = new THREE.Box3().expandByPoint(new THREE.Vector3());
    for (let slot = 0; slot < slotBounds.length; slot += 1) {
      const bound = slotBounds[slot]!;
      if (bound.isEmpty()) continue;
      matrix.fromArray(data, row * stride + slot * 16);
      rowBounds.union(scratchBounds.copy(bound).applyMatrix4(matrix));
    }
    rowBounds.min.multiplyScalar(maxWeight);
    rowBounds.max.multiplyScalar(maxWeight);
    rowBounds.expandByScalar(1e-4);
    poseBounds.union(rowBounds);
    return rowBounds;
  });

  const posedPositions = new THREE.BufferAttribute(new Float32Array(positions.count * 3), 3);
  const proxyGeometry = new THREE.BufferGeometry().setIndex(geometry.index);
  proxyGeometry.setAttribute("position", posedPositions);
  proxyGeometry.setAttribute("uv", geometry.getAttribute("uv"));
  proxyGeometry.boundingBox = poseBounds;
  proxyGeometry.boundingSphere = poseBounds.getBoundingSphere(new THREE.Sphere());
  for (const group of geometry.groups) {
    if (!Array.isArray(materials) || materials[group.materialIndex ?? 0]?.visible === true) {
      proxyGeometry.addGroup(group.start, group.count, group.materialIndex);
    }
  }
  const proxy = new THREE.Mesh(proxyGeometry, materials);
  const localRay = new THREE.Ray();
  const inverse = new THREE.Matrix4();
  const sample: BoneTextureSample = { rowA: 0, rowB: 0, t: 0 };
  const bones = new Float64Array(layout.boneCount * 16);
  mesh.raycast = (raycaster, hits) => {
    if (!mesh.visible || (Array.isArray(materials) ? proxyGeometry.groups.length === 0 : !materials.visible)) return;
    for (let instance = 0; instance < mesh.count; instance += 1) {
      mesh.getMatrixAt(instance, matrix);
      proxy.matrixWorld.multiplyMatrices(mesh.matrixWorld, matrix);
      inverse.copy(proxy.matrixWorld).invert();
      localRay.copy(raycaster.ray).applyMatrix4(inverse);
      if (!localRay.intersectsBox(poseBounds)) continue;

      const clip = play.getX(instance);
      const time = uniforms.crowdTime.value * play.getZ(instance) + play.getY(instance);
      sampleBoneTexture(layout.clips[clip]!, layout.fps, time, loops[clip]!, sample);
      const rowA = rows[sample.rowA]!;
      const rowB = rows[sample.rowB]!;
      scratchBounds.min.copy(rowA.min).lerp(rowB.min, sample.t);
      scratchBounds.max.copy(rowA.max).lerp(rowB.max, sample.t);
      if (!localRay.intersectsBox(scratchBounds)) continue;
      const a = sample.rowA * stride;
      const b = sample.rowB * stride;
      for (let i = 0; i < bones.length; i += 1) {
        bones[i] = data[a + i]! * (1 - sample.t) + data[b + i]! * sample.t;
      }
      for (const i of referenced) {
        vertex.fromBufferAttribute(positions, i);
        const { x, y, z } = vertex;
        let sx = 0, sy = 0, sz = 0;
        for (let c = 0; c < 4; c += 1) {
          const weight = weights.getComponent(i, c);
          if (weight <= 0) continue;
          const j = indices.getComponent(i, c) * 16;
          sx += weight * (bones[j]! * x + bones[j + 4]! * y + bones[j + 8]! * z + bones[j + 12]!);
          sy += weight * (bones[j + 1]! * x + bones[j + 5]! * y + bones[j + 9]! * z + bones[j + 13]!);
          sz += weight * (bones[j + 2]! * x + bones[j + 6]! * y + bones[j + 10]! * z + bones[j + 14]!);
        }
        posedPositions.setXYZ(i, sx, sy, sz);
      }

      const firstHit = hits.length;
      proxy.raycast(raycaster, hits);
      for (let i = firstHit; i < hits.length; i += 1) {
        hits[i]!.object = mesh;
        hits[i]!.instanceId = instance;
      }
    }
  };
  return poseBounds;
}
