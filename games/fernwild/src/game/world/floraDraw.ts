import * as THREE from "three";

import { registerGeneratorMesh, type GeneratorMeshSource } from "@jgengine/core/generator/generatorMesh.draw";

import { FLORA_OUTPUT, FLORA_SURFACES, isFloraMesh, type FloraMesh, type FloraPart, type FloraSurface } from "../flora";

/** Bare metal catches the sun, foil is thin and lit from both faces, glow shines whatever the light. */
const MATERIALS: Record<FloraSurface, THREE.Material> = {
  metal: new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.55, roughness: 0.42 }),
  foil: new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.35, roughness: 0.5, side: THREE.DoubleSide }),
  glow: new THREE.MeshBasicMaterial({ vertexColors: true }),
};

function partGeometry(part: FloraPart): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  const colors = new Float32Array(part.colors.length);
  const color = new THREE.Color();
  for (let i = 0; i < colors.length; i += 3) {
    color.setRGB(part.colors[i] ?? 0, part.colors[i + 1] ?? 0, part.colors[i + 2] ?? 0, THREE.SRGBColorSpace);
    colors[i] = color.r;
    colors[i + 1] = color.g;
    colors[i + 2] = color.b;
  }
  geometry.setAttribute("position", new THREE.BufferAttribute(part.positions, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geometry.setIndex(new THREE.BufferAttribute(part.indices, 1));
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/** Every draw one machine flora mesh makes: a geometry per finish it uses, each on that finish's shared material. */
export function floraDraws(mesh: FloraMesh): GeneratorMeshSource[] {
  return FLORA_SURFACES.flatMap((surface) => {
    const part = mesh.parts[surface];
    return part === undefined ? [] : [{ geometry: partGeometry(part), material: MATERIALS[surface], castShadow: surface !== "glow", receiveShadow: surface !== "glow" }];
  });
}

registerGeneratorMesh(FLORA_OUTPUT, (output) => (isFloraMesh(output) ? floraDraws(output) : null));
