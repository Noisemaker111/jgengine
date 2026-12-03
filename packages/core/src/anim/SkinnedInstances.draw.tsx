/** @jsxImportSource @jgengine/core/ui/jsx */
import { useRef } from "@jgengine/core/ui/jsx";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";

import { planBoneTexture, type BoneTextureLayout } from "@jgengine/core/anim/boneTexture";

import { measureLocalBounds } from "@jgengine/core/model/measureBounds.draw";
import { floatAttribute } from "@jgengine/core/model/modelMeshMerge.draw";
import { preloadSceneModel } from "@jgengine/core/model/entityModelDraw.draw";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { EngineDraw, EngineFrameState } from "@jgengine/core/frame/engineLoop.draw";
import { EngineDrawMount } from "@jgengine/core/frame/useEngineDraw.draw";

/** A rig to bake: a loaded scene with skinned meshes and its clips. */
export interface SkinnedCrowdSource {
  scene: THREE.Object3D;
  animations: readonly THREE.AnimationClip[];
}

/** Options for {@link bakeSkinnedCrowd}. */
export interface BakeSkinnedCrowdOptions {
  /** Clip names to bake, in order; default every clip on the rig. */
  clips?: readonly string[] | undefined;
  /** Baked samples per second. Default 30. */
  fps?: number | undefined;
  /** Clips that hold their last pose instead of looping. */
  once?: readonly string[] | undefined;
  maxTextureSize?: number;
  /** For strict rigid draws, retain secondary UVs and tangents, rejecting other extra attributes. @internal */
  rigidSurfaceAttributes?: { addsTangentSpace?: (material: THREE.Material) => boolean } | undefined;
}

/** A rig baked for instancing: one merged geometry, the bone-matrix texture and its layout. */
export interface BakedSkinnedCrowd {
  geometry: THREE.BufferGeometry;
  /** One material per merged mesh, in geometry-group order, not yet patched. */
  materials: THREE.Material[];
  /** The bone-matrix texture, or `null` for a rig with no clips: a static character needs no sampling. */
  texture: THREE.DataTexture | null;
  layout: BoneTextureLayout | null;
  /** Per clip: whether it loops. Same order as `layout.clips`. */
  loops: boolean[];
  clipIndex: ReadonlyMap<string, number>;
  /** Whether members play the baked clips; false for a static character, whose geometry never moves. */
  animated: boolean;
  /** Bind-pose bounds of every merged part, for placement that matches the per-entity path. */
  bounds: THREE.Box3;
  dispose(): void;
}

interface BoneSlot {
  node: THREE.Object3D;
  inverse: THREE.Matrix4;
}

const IDENTITY = new THREE.Matrix4();

function slotFor(slots: BoneSlot[], node: THREE.Object3D, inverse: THREE.Matrix4): number {
  const found = slots.findIndex((slot) => slot.node === node && slot.inverse.equals(inverse));
  if (found >= 0) return found;
  slots.push({ node, inverse: inverse.clone() });
  return slots.length - 1;
}

function firstMaterial(material: THREE.Material | THREE.Material[]): THREE.Material {
  return Array.isArray(material) ? material[0]! : material;
}

/** Node names any of the clips animate, so a rigid part rides the nearest one that carries it. */
function animatedNodeNames(clips: readonly THREE.AnimationClip[]): Set<string> {
  const names = new Set<string>();
  for (const clip of clips) {
    for (const track of clip.tracks) {
      const parsed = THREE.PropertyBinding.parseTrackName(track.name);
      if (parsed.nodeName !== undefined && parsed.nodeName.length > 0) names.add(parsed.nodeName);
    }
  }
  return names;
}

/** The nearest node (self included) a clip moves, or the root when nothing above this mesh is animated. */
function rigidSlotNode(mesh: THREE.Object3D, root: THREE.Object3D, animated: ReadonlySet<string>): THREE.Object3D {
  let node: THREE.Object3D | null = mesh;
  while (node !== null) {
    if (animated.has(node.name)) return node;
    if (node === root) break;
    node = node.parent;
  }
  return root;
}

const skinVertex = new THREE.Vector3();

/**
 * A static batch has no bone texture to place a skin, so bake each vertex where the model shows it:
 * skinned at its bind pose, then carried by the mesh's own transform into the root's frame. Normals
 * follow the mesh transform.
 */
function placeStaticSkin(geometry: THREE.BufferGeometry, skinned: THREE.SkinnedMesh, relative: THREE.Matrix4): void {
  const positions = geometry.getAttribute("position");
  for (let vertex = 0; vertex < positions.count; vertex += 1) {
    skinned.getVertexPosition(vertex, skinVertex).applyMatrix4(relative);
    positions.setXYZ(vertex, skinVertex.x, skinVertex.y, skinVertex.z);
  }
  const normals = geometry.getAttribute("normal");
  const normalMatrix = new THREE.Matrix3().getNormalMatrix(relative);
  for (let vertex = 0; vertex < normals.count; vertex += 1) {
    skinVertex.fromBufferAttribute(normals, vertex).applyMatrix3(normalMatrix).normalize();
    normals.setXYZ(vertex, skinVertex.x, skinVertex.y, skinVertex.z);
  }
}

/** Attribute layout two geometries must agree on before their vertices can share a draw. */
function layoutKey(geometry: THREE.BufferGeometry): string {
  const parts: string[] = [];
  for (const name of Object.keys(geometry.attributes).sort()) {
    const attribute = geometry.attributes[name]!;
    parts.push(`${name}:${attribute.itemSize}:${attribute.normalized === true ? 1 : 0}`);
  }
  return parts.join(",");
}

/**
 * Gives a part without an index the identity one, so every part merges as indexed (mixed indexed and
 * non-indexed sources, a box plus an icosahedron, refuse to merge into one draw). Keeping the index
 * keeps the source's shared vertices: the same triangles in the same order, so the same pixels, with
 * each vertex shaded once instead of once per triangle corner (flattening the parts made Harbor
 * Heat's baked cars shade about three times the vertices, in every pass that draws them).
 */
function indexed(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  if (geometry.index !== null) return geometry;
  const count = geometry.getAttribute("position").count;
  const identity = count > 65535 ? new Uint32Array(count) : new Uint16Array(count);
  for (let vertex = 0; vertex < count; vertex += 1) identity[vertex] = vertex;
  geometry.setIndex(new THREE.BufferAttribute(identity, 1));
  return geometry;
}

/** Copies the attributes a batch can draw: the vertex, its normal and its texture coordinate. */
function bakePart(mesh: THREE.Mesh, relative: THREE.Matrix4, surface?: ReadonlyMap<string, number>): { geometry: THREE.BufferGeometry; layout: string; material: THREE.Material } {
  const source = mesh.geometry;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", floatAttribute(source.getAttribute("position")));
  if (source.getAttribute("normal") !== undefined) geometry.setAttribute("normal", floatAttribute(source.getAttribute("normal")));
  else geometry.setAttribute("normal", new THREE.Float32BufferAttribute(new Float32Array(source.getAttribute("position").count * 3), 3));
  const uv = source.getAttribute("uv");
  geometry.setAttribute("uv", uv !== undefined ? floatAttribute(uv) : new THREE.Float32BufferAttribute(new Float32Array(source.getAttribute("position").count * 2), 2));
  if (surface !== undefined) {
    for (const [name, size] of surface) {
      const attribute = source.getAttribute(name);
      geometry.setAttribute(name, attribute !== undefined ? floatAttribute(attribute) : new THREE.Float32BufferAttribute(new Float32Array(geometry.getAttribute("position").count * size), size));
    }
  }
  if (source.index !== null) geometry.setIndex(source.index.clone());
  geometry.applyMatrix4(relative);
  return { geometry: indexed(geometry), layout: "", material: firstMaterial(mesh.material) };
}

const RIGID_ATTRIBUTES = { tangent: 4, uv1: 2, uv2: 2, uv3: 2 } as const;

function rigidSurfaceLayout(root: THREE.Object3D, addsTangentSpace: ((material: THREE.Material) => boolean) | undefined): ReadonlyMap<string, number> {
  const layout = new Map<string, number>();
  let requiresDerivedTangents = false;
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (mesh.isMesh !== true) return;
    for (const [name, attribute] of Object.entries(mesh.geometry.attributes)) {
      if (name === "position" || name === "normal" || name === "uv") continue;
      const size = RIGID_ATTRIBUTES[name as keyof typeof RIGID_ATTRIBUTES];
      if (size === undefined || attribute.itemSize !== size) throw new Error(`Rigid crowd bake cannot preserve vertex attribute "${name}"`);
      layout.set(name, size);
    }
    const material = mesh.material as THREE.MeshPhysicalMaterial;
    if (mesh.geometry.getAttribute("tangent") === undefined &&
      (material.normalMap != null || material.clearcoatNormalMap != null || material.anisotropy > 0 || addsTangentSpace?.(material) === true)) {
      requiresDerivedTangents = true;
    }
  });
  if (layout.has("tangent") && requiresDerivedTangents) throw new Error("Rigid crowd bake cannot mix authored and derived tangents");
  return layout;
}

/**
 * Bakes a rig for {@link SkinnedInstances}: merges its meshes into one geometry per material, samples
 * every requested clip at `fps`, and writes each slot's model-space matrix into a float texture laid
 * out by `planBoneTexture`. A skinned mesh contributes its bones as slots; a rig-less part that a
 * clip moves contributes that node, with its vertices weighted fully to it, so a node-transform
 * character (a walking miniature with rotating limbs) batches through the same shader. A model with
 * no clips at all bakes to `animated: false`: one merged geometry per material and no texture.
 * Meshes with several materials keep only the first. Exported for tests and custom crowd renderers.
 * @internal
 */
export function bakeSkinnedCrowd(source: SkinnedCrowdSource, options: BakeSkinnedCrowdOptions = {}): BakedSkinnedCrowd {
  const root = cloneSkinned(source.scene);
  root.position.set(0, 0, 0);
  root.quaternion.identity();
  root.scale.set(1, 1, 1);
  root.updateMatrixWorld(true);

  const names = options.clips ?? source.animations.map((clip) => clip.name);
  const clips = names.map((name) => {
    const clip = THREE.AnimationClip.findByName(source.animations as THREE.AnimationClip[], name);
    if (clip === null) throw new Error(`bakeSkinnedCrowd: no clip named "${name}"`);
    return clip;
  });
  const animatedClips = clips.length > 0 ? clips : (source.animations as THREE.AnimationClip[]);
  const animatedNames = animatedNodeNames(animatedClips);
  const surface = options.rigidSurfaceAttributes === undefined ? undefined : rigidSurfaceLayout(root, options.rigidSurfaceAttributes.addsTangentSpace);
  const rootInverse = root.matrixWorld.clone().invert();

  const slots: BoneSlot[] = [];
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const bounds = new THREE.Box3();
  const groups = new Map<string, { geometry: THREE.BufferGeometry; material: THREE.Material }>();

  root.updateMatrixWorld(true);
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (mesh.isMesh !== true || Array.isArray(mesh.material) || mesh.material === undefined) return;
    if (Object.keys(mesh.geometry.morphAttributes).length > 0) throw new Error("bakeSkinnedCrowd: the rig has morph targets");
    if (mesh.geometry.getAttribute("position") === undefined) return;

    const skinned = mesh as THREE.SkinnedMesh;
    let part: { geometry: THREE.BufferGeometry; layout: string; material: THREE.Material };
    if (skinned.isSkinnedMesh === true) {
      const source = mesh.geometry;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", floatAttribute(source.getAttribute("position")));
      if (source.getAttribute("normal") !== undefined) geometry.setAttribute("normal", floatAttribute(source.getAttribute("normal")));
      else geometry.setAttribute("normal", new THREE.Float32BufferAttribute(new Float32Array(source.getAttribute("position").count * 3), 3));
      const uv = source.getAttribute("uv");
      geometry.setAttribute("uv", uv !== undefined ? floatAttribute(uv) : new THREE.Float32BufferAttribute(new Float32Array(source.getAttribute("position").count * 2), 2));
      if (source.index !== null) geometry.setIndex(source.index.clone());
      if (clips.length > 0) geometry.applyMatrix4(skinned.bindMatrix);
      else placeStaticSkin(geometry, skinned, new THREE.Matrix4().multiplyMatrices(rootInverse, mesh.matrixWorld));

      const skinIndex = source.getAttribute("skinIndex");
      const skinWeight = source.getAttribute("skinWeight");
      const remapped = new Float32Array(skinIndex.count * 4);
      const weights = new Float32Array(skinWeight.count * 4);
      const bySkeletonIndex = skinned.skeleton.bones.map((bone, index) => slotFor(slots, bone, skinned.skeleton.boneInverses[index]!));
      for (let v = 0; v < skinIndex.count; v += 1) {
        for (let c = 0; c < 4; c += 1) {
          remapped[v * 4 + c] = bySkeletonIndex[skinIndex.getComponent(v, c)] ?? 0;
          weights[v * 4 + c] = skinWeight.getComponent(v, c);
        }
      }
      geometry.setAttribute("skinIndex", new THREE.Float32BufferAttribute(remapped, 4));
      geometry.setAttribute("skinWeight", new THREE.Float32BufferAttribute(weights, 4));
      part = { geometry: indexed(geometry), layout: layoutKey(geometry), material: firstMaterial(mesh.material) };
    } else {
      const slotNode = rigidSlotNode(mesh, root, animatedNames);
      const nodeInverse = slotNode.matrixWorld.clone().invert();
      const slot = slotFor(slots, slotNode, IDENTITY);
      const relative = new THREE.Matrix4().multiplyMatrices(nodeInverse, mesh.matrixWorld);
      part = bakePart(mesh, relative, surface);
      const count = part.geometry.getAttribute("position").count;
      const skinIndex = new Float32Array(count * 4);
      const skinWeight = new Float32Array(count * 4);
      for (let v = 0; v < count; v += 1) {
        skinIndex[v * 4] = slot;
        skinWeight[v * 4] = 1;
      }
      part.geometry.setAttribute("skinIndex", new THREE.Float32BufferAttribute(skinIndex, 4));
      part.geometry.setAttribute("skinWeight", new THREE.Float32BufferAttribute(skinWeight, 4));
      part.layout = layoutKey(part.geometry);
    }

    // Vertices are already in slot space, chosen per vertex by skinIndex, so parts that share a
    // material and a vertex layout merge into one draw whatever node moves them.
    const key = `${part.material.uuid}|${part.layout}`;
    const existing = groups.get(key);
    if (existing === undefined) groups.set(key, { geometry: part.geometry, material: part.material });
    else {
      const merged = mergeGeometries([existing.geometry, part.geometry], false);
      if (merged === null) {
        groups.set(`${key}|${groups.size}`, { geometry: part.geometry, material: part.material });
      } else {
        existing.geometry.dispose();
        part.geometry.dispose();
        existing.geometry = merged;
      }
    }
  });

  for (const group of groups.values()) {
    geometries.push(group.geometry);
    // The bake keeps position, normal and uv only, so a material that multiplies vertex colours would
    // read the missing attribute as black.
    materials.push(group.material.vertexColors ? Object.assign(group.material.clone(), { vertexColors: false }) : group.material);
  }
  if (geometries.length === 0) throw new Error("bakeSkinnedCrowd: the source has no drawable mesh");
  // Measured exactly as the full model path measures it (skinned meshes at their skin-applied bind
  // pose), so a crowd copy is normalised to the same height. A skinned mesh's own node transform is
  // not what places its vertices; its bones are.
  const measured = measureLocalBounds(root);
  if (measured !== null) bounds.set(new THREE.Vector3(...measured.min), new THREE.Vector3(...measured.max));
  // The shader transforms a normal by the slot matrix, which is only exact for uniform scale.
  const scale = new THREE.Vector3();
  for (const slot of slots) {
    slot.node.matrixWorld.decompose(new THREE.Vector3(), new THREE.Quaternion(), scale);
    if (Math.abs(scale.x - scale.y) > 1e-4 || Math.abs(scale.y - scale.z) > 1e-4) {
      throw new Error("bakeSkinnedCrowd: the rig animates a node with non-uniform scale");
    }
  }
  const geometry = geometries.length === 1 ? geometries[0]! : mergeGeometries(geometries, true);
  if (geometries.length > 1) for (const part of geometries) part.dispose();
  if (geometry === null) throw new Error("bakeSkinnedCrowd: could not merge the rig's meshes");
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();

  if (clips.length === 0) {
    return {
      geometry,
      materials,
      texture: null,
      layout: null,
      loops: [],
      clipIndex: new Map(),
      animated: false,
      bounds,
      dispose() {
        geometry.dispose();
      },
    };
  }

  const layout = planBoneTexture({
    boneCount: slots.length,
    clips: clips.map((clip) => ({ name: clip.name, duration: clip.duration })),
    fps: options.fps,
    maxTextureSize: options.maxTextureSize,
  });

  const data = new Float32Array(layout.width * layout.height * 4);
  const mixer = new THREE.AnimationMixer(root);
  const matrix = new THREE.Matrix4();
  clips.forEach((clip, clipIndex) => {
    const baked = layout.clips[clipIndex]!;
    const action = mixer.clipAction(clip);
    action.play();
    for (let frame = 0; frame < baked.frameCount; frame += 1) {
      action.time = Math.min(frame / layout.fps, clip.duration);
      mixer.update(0);
      root.updateMatrixWorld(true);
      const rowOffset = (baked.startFrame + frame) * layout.width * 4;
      slots.forEach((slot, s) => {
        matrix.multiplyMatrices(rootInverse, slot.node.matrixWorld).multiply(slot.inverse);
        data.set(matrix.elements, rowOffset + s * 16);
      });
    }
    action.stop();
  });
  mixer.uncacheRoot(root);

  const texture = new THREE.DataTexture(data, layout.width, layout.height, THREE.RGBAFormat, THREE.FloatType);
  texture.minFilter = THREE.NearestFilter;
  texture.magFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;

  const once = new Set(options.once ?? []);
  return {
    geometry,
    materials,
    texture,
    layout,
    loops: layout.clips.map((clip) => !once.has(clip.name)),
    clipIndex: new Map(layout.clips.map((clip, index) => [clip.name, index])),
    animated: true,
    bounds,
    dispose() {
      geometry.dispose();
      texture.dispose();
    },
  };
}

/** Uniforms shared by every material of one crowd; `crowdTime` advances once per frame. */
export interface CrowdUniforms {
  crowdBones: { value: THREE.DataTexture };
  crowdTime: { value: number };
  crowdClips: { value: THREE.Vector4[] };
}

/**
 * Builds the uniforms a crowd material reads: the texture and per-clip start, frames, fps and loop.
 * @internal
 */
export function createCrowdUniforms(baked: BakedSkinnedCrowd): CrowdUniforms {
  const layout = baked.layout;
  if (baked.texture === null || layout === null) throw new Error("createCrowdUniforms: the rig is static and needs no crowd uniforms");
  return {
    crowdBones: { value: baked.texture },
    crowdTime: { value: 0 },
    crowdClips: {
      value: layout.clips.map((clip, index) => new THREE.Vector4(clip.startFrame, clip.frameCount, layout.fps, baked.loops[index] ? 1 : 0)),
    },
  };
}

const CROWD_HEADER = /* glsl */ `
uniform highp sampler2D crowdBones;
uniform float crowdTime;
uniform vec4 crowdClips[CROWD_CLIP_COUNT];
attribute vec4 skinIndex;
attribute vec4 skinWeight;
attribute vec3 crowdPlay;
mat4 crowdMatrix;
bool crowdReady = false;
mat4 crowdBone(float slot, float row) {
  int x = int(slot + 0.5) * 4;
  int y = int(row + 0.5);
  return mat4(
    texelFetch(crowdBones, ivec2(x, y), 0),
    texelFetch(crowdBones, ivec2(x + 1, y), 0),
    texelFetch(crowdBones, ivec2(x + 2, y), 0),
    texelFetch(crowdBones, ivec2(x + 3, y), 0));
}
mat4 crowdSkin() {
  if (crowdReady) return crowdMatrix;
  vec4 clip = crowdClips[int(crowdPlay.x + 0.5)];
  float span = clip.y - 1.0;
  float raw = (crowdTime * crowdPlay.z + crowdPlay.y) * clip.z;
  float frame = clip.w > 0.5 ? mod(raw, span) : clamp(raw, 0.0, span);
  float a = floor(frame);
  float t = frame - a;
  float rowA = clip.x + a;
  float rowB = clip.x + min(a + 1.0, span);
  crowdMatrix = mat4(0.0);
  for (int i = 0; i < 4; i++) {
    float w = skinWeight[i];
    if (w > 0.0) crowdMatrix += w * ((1.0 - t) * crowdBone(skinIndex[i], rowA) + t * crowdBone(skinIndex[i], rowB));
  }
  crowdReady = true;
  return crowdMatrix;
}
`;

/**
 * Patches a material so each instance skins itself from the crowd texture: per-instance `crowdPlay`
 * is (clip index, time offset, speed). Works on any built-in material, the depth material for
 * shadows included.
 * @internal
 */
export function patchCrowdMaterial<T extends THREE.Material>(material: T, uniforms: CrowdUniforms): T {
  const clipCount = Math.max(1, uniforms.crowdClips.value.length);
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\n#define CROWD_CLIP_COUNT ${clipCount}\n${CROWD_HEADER}`)
      .replace("#include <beginnormal_vertex>", "#include <beginnormal_vertex>\nobjectNormal = mat3(crowdSkin()) * objectNormal;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\ntransformed = (crowdSkin() * vec4(transformed, 1.0)).xyz;");
  };
  material.customProgramCacheKey = () => `jg-crowd-${clipCount}`;
  return material;
}

/** One crowd member: where it stands and what it plays. */
export interface CrowdInstance {
  position: readonly [number, number, number];
  rotationY?: number;
  scale?: number;
  /** A baked clip name; a static rig draws bind pose whatever the member names. */
  clip?: string;
  /** Seconds into the clip at crowd time zero, so members do not move in lockstep. */
  timeOffset?: number;
  /** Playback rate. Default 1. */
  speed?: number;
}

/** Props for {@link SkinnedInstances}. */
export interface SkinnedInstancesProps {
  url: string;
  instances: readonly CrowdInstance[];
  /** Clip names to bake; default every clip on the rig. */
  clips?: readonly string[];
  /** Clips that hold their last pose instead of looping. */
  once?: readonly string[];
  fps?: number;
  /** Uniform scale applied to every member, e.g. to normalize a rig to a height. */
  modelScale?: number;
  castShadow?: boolean;
  receiveShadow?: boolean;
  /** Multiplies crowd time; `0` freezes every member. Default 1. */
  timeScale?: number;
}

const scratchMatrix = new THREE.Matrix4();
const scratchQuaternion = new THREE.Quaternion();
const scratchPosition = new THREE.Vector3();
const scratchScale = new THREE.Vector3();

/**
 * Draw-side form of {@link SkinnedInstances}: loads the rig through the shared per-url GLTF cache,
 * bakes its clips to the bone texture once per (url, clips, once, fps) signature, and rebuilds the
 * instanced mesh when capacity changes or rewrites its buffers when the instance list does — the
 * same boundaries the old memos and layout effect had.
 */
export function skinnedInstancesDraw(getProps: () => SkinnedInstancesProps): EngineDraw {
  let gltf: GLTF | null = null;
  let baked: BakedSkinnedCrowd | null = null;
  let uniforms: CrowdUniforms | null = null;
  let materials: THREE.Material[] = [];
  let depthMaterial: THREE.MeshDepthMaterial | null = null;
  let mesh: THREE.InstancedMesh | null = null;
  let mountState: EngineFrameState | null = null;
  let loadKey = "";
  let builtInstances: readonly CrowdInstance[] | null = null;
  let builtModelScale = 0;
  let builtCapacity = -1;
  let generation = 0;

  const disposeScene = () => {
    if (mesh !== null && mountState !== null) mountState.scene.remove(mesh);
    mesh?.dispose();
    mesh = null;
    for (const material of materials) material.dispose();
    materials = [];
    depthMaterial?.dispose();
    depthMaterial = null;
    baked?.dispose();
    baked = null;
    uniforms = null;
    builtCapacity = -1;
  };

  const writeInstances = () => {
    const target = mesh;
    const rig = baked;
    if (target === null || rig === null) return;
    const props = getProps();
    const modelScale = props.modelScale ?? 1;
    const play = uniforms === null ? null : (target.geometry.getAttribute("crowdPlay") as THREE.InstancedBufferAttribute);
    props.instances.forEach((instance, i) => {
      const scale = (instance.scale ?? 1) * modelScale;
      scratchQuaternion.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, instance.rotationY ?? 0);
      scratchMatrix.compose(scratchPosition.set(instance.position[0], instance.position[1], instance.position[2]), scratchQuaternion, scratchScale.set(scale, scale, scale));
      target.setMatrixAt(i, scratchMatrix);
      play?.setXYZ(i, instance.clip === undefined ? 0 : rig.clipIndex.get(instance.clip) ?? 0, instance.timeOffset ?? 0, instance.speed ?? 1);
    });
    target.count = props.instances.length;
    target.instanceMatrix.needsUpdate = true;
    if (play !== null) play.needsUpdate = true;
    target.computeBoundingSphere();
    // Poses reach past the bind-pose bounds (arms out, a lunge), so pad the cull sphere.
    if (target.boundingSphere !== null) target.boundingSphere.radius += (rig.geometry.boundingSphere?.radius ?? 0) * modelScale;
    builtInstances = props.instances;
    builtModelScale = modelScale;
  };

  const bakeScene = () => {
    if (gltf === null || mountState === null) return;
    disposeScene();
    const props = getProps();
    const next = bakeSkinnedCrowd({ scene: gltf.scene, animations: gltf.animations }, { clips: props.clips, once: props.once, fps: props.fps });
    baked = next;
    uniforms = next.animated ? createCrowdUniforms(next) : null;
    materials = next.materials.map((material) => (uniforms === null ? material.clone() : patchCrowdMaterial(material.clone(), uniforms)));
    depthMaterial = uniforms === null ? null : patchCrowdMaterial(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }), uniforms);
    builtCapacity = -1;
  };

  const syncMesh = () => {
    if (baked === null || mountState === null) return;
    const props = getProps();
    const capacity = Math.max(1, props.instances.length);
    if (mesh === null || capacity !== builtCapacity) {
      if (mesh !== null && mountState !== null) mountState.scene.remove(mesh);
      mesh?.dispose();
      mesh = new THREE.InstancedMesh(baked.geometry, materials.length === 1 ? materials[0] ?? materials : materials, capacity);
      if (depthMaterial !== null) mesh.customDepthMaterial = depthMaterial;
      if (uniforms !== null) mesh.geometry.setAttribute("crowdPlay", new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3));
      mesh.castShadow = props.castShadow ?? true;
      mesh.receiveShadow = props.receiveShadow ?? true;
      mountState.scene.add(mesh);
      builtCapacity = capacity;
      builtInstances = null;
    } else {
      mesh.castShadow = props.castShadow ?? true;
      mesh.receiveShadow = props.receiveShadow ?? true;
    }
    if (builtInstances !== props.instances || builtModelScale !== (props.modelScale ?? 1)) writeInstances();
  };

  return {
    mount(state: EngineFrameState) {
      mountState = state;
      const props = getProps();
      loadKey = `${props.url}\u0000${props.clips?.join("\u0000") ?? ""}\u0000${props.once?.join("\u0000") ?? ""}\u0000${props.fps ?? ""}`;
      const gen = ++generation;
      void preloadSceneModel(props.url).then((loaded) => {
        if (gen !== generation) return;
        gltf = loaded;
        bakeScene();
        syncMesh();
      }).catch(() => {});
    },
    update(state: EngineFrameState) {
      mountState = state;
      const props = getProps();
      const nextKey = `${props.url}\u0000${props.clips?.join("\u0000") ?? ""}\u0000${props.once?.join("\u0000") ?? ""}\u0000${props.fps ?? ""}`;
      if (nextKey !== loadKey) {
        loadKey = nextKey;
        generation += 1;
        gltf = null;
        disposeScene();
        const gen = generation;
        void preloadSceneModel(props.url).then((loaded) => {
          if (gen !== generation) return;
          gltf = loaded;
          bakeScene();
          syncMesh();
        }).catch(() => {});
        return;
      }
      if (gltf !== null && baked === null) {
        bakeScene();
      }
      syncMesh();
    },
    frame(_state: EngineFrameState, delta: number) {
      if (uniforms !== null) uniforms.crowdTime.value += delta * (getProps().timeScale ?? 1);
    },
    dispose(_state: EngineFrameState) {
      generation += 1;
      disposeScene();
      mountState = null;
      gltf = null;
    },
  };
}

/**
 * Renders many animated copies of one rigged model in a single instanced draw per material: the
 * rig's clips are baked to a bone-matrix texture once, and each instance samples its own clip, time
 * offset and speed on the GPU. For crowds, spectators and distant NPCs; a character that needs
 * blending, IK or attachments stays an entity model.
 */
export function SkinnedInstances(props: SkinnedInstancesProps) {
  const latest = useRef<SkinnedInstancesProps>(props);
  latest.current = props;
  return <EngineDrawMount create={() => skinnedInstancesDraw(() => latest.current)} deps={[props.url, props.clips?.join("\u0000"), props.once?.join("\u0000"), props.fps]} />;
}
