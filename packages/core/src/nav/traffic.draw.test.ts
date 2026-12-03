import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import * as THREE from "three";

import { crowdKindOf, crowdKindReady, setCrowdKindReady } from "../anim/crowdRegistry.draw";
import type { EngineFrameState } from "../frame/engineLoop.draw";
import { createPointerService, POINTER_ENTITY_INSTANCES_KEY } from "../input/pointerService.draw";
import { MaterialTextureLoader } from "../material/materialAsset.draw";
import { preloadSceneModel } from "../model/entityModelDraw.draw";
import { clearModelLoadFallbacks } from "../model/modelLoad.draw";
import { modelPlacementTransform } from "../model/modelRender.draw";
import { DEFAULT_CULLING_SETTINGS } from "../visibility/settings";
import { createLaneGraph } from "./laneGraph";
import { createTraffic } from "./traffic";
import { createTrafficDraw } from "./traffic.draw";

const progressEvent = Object.getOwnPropertyDescriptor(globalThis, "ProgressEvent");
beforeEach(() => {
  if (progressEvent !== undefined) return;
  Object.defineProperty(globalThis, "ProgressEvent", {
    configurable: true,
    value: class extends Event {
      constructor(type: string, init: ProgressEventInit) {
        super(type);
        Object.assign(this, init);
      }
    },
  });
});
afterEach(() => {
  if (progressEvent === undefined) Reflect.deleteProperty(globalThis, "ProgressEvent");
});

const encode = (json: unknown) => `data:application/json,${encodeURIComponent(JSON.stringify(json))}`;
const triangle = new Float32Array([-1, 0, -1, 0, 0, 1, 1, 0, -1]);
const bufferUri = (data: Float32Array) => `data:application/octet-stream;base64,${Buffer.from(data.buffer).toString("base64")}`;
const carGltf = {
  asset: { version: "2.0" },
  scene: 0,
  scenes: [{ nodes: [0, 1] }],
  nodes: [{ mesh: 0 }, { mesh: 1, translation: [0, -0.1, 0] }],
  meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }, { primitives: [{ attributes: { POSITION: 0 }, material: 1 }] }],
  materials: [{ name: "Paint" }, { name: "Glass" }],
  buffers: [{ byteLength: triangle.byteLength, uri: bufferUri(triangle) }],
  bufferViews: [{ buffer: 0, byteLength: triangle.byteLength }],
  accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [-1, 0, -1], max: [1, 0, 1] }],
};
const car = {
  url: encode(carGltf),
  material: { color: "#ff0000", materials: ["Paint"] },
  y: 1,
};

function surfaceModel(attributes: readonly [string, string, number[]][]) {
  const gltf = structuredClone(carGltf);
  const extra: Record<string, number> = { POSITION: 0 };
  for (const [name, type, values] of attributes) {
    const data = new Float32Array(values);
    const byteLength = data.byteLength;
    extra[name] = gltf.accessors.length;
    gltf.accessors.push({ bufferView: gltf.bufferViews.length, componentType: 5126, count: 3, type, min: [], max: [] });
    gltf.bufferViews.push({ buffer: gltf.buffers.length, byteLength });
    gltf.buffers.push({ byteLength, uri: bufferUri(data) });
  }
  gltf.meshes[0]!.primitives[0]!.attributes = extra as { POSITION: number };
  return { ...car, url: encode(gltf) };
}

function sceneFrame() {
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1200, 1200, 30, -30, 0.1, 100);
  camera.position.set(1000, 10, 0);
  camera.up.set(0, 0, -1);
  camera.lookAt(1000, 0, 0);
  const meshes = () => scene.children.filter((part): part is THREE.InstancedMesh => part instanceof THREE.InstancedMesh);
  const state = { scene, camera, invalidate() {} } as EngineFrameState;
  return { state, scene, camera, meshes };
}

function fleet(count: number) {
  const graph = createLaneGraph({ lanes: [{ id: "lane", points: [[0, 0, 0], [2500, 0, 0]], speed: 10 }] });
  const traffic = createTraffic({ graph, seed: "traffic-draw" });
  for (let i = 0; i < count; i++) expect(traffic.add(`car-${i}`, { laneId: "lane", arc: 10 + i * 10, speed: 3 })).toBe(true);
  return traffic;
}

describe("createTrafficDraw", () => {
  test("shows 200 cars of one shared kind, preserving paint, placement and IDs through promotion", async () => {
    const { state, scene, camera, meshes } = sceneFrame();
    const traffic = fleet(201);
    const owned = new Set<string>();
    const draw = createTrafficDraw({
      models: [car, { ...car, material: { ...car.material, color: "#0000ff" } }],
      getTraffic: () => traffic,
      modelIndex: (view) => view.id === "car-0" ? 0 : 1,
      capacityPerKind: 200,
      groundHeightAt: () => 2,
      ownsCar: (id) => owned.has(id),
    });
    const entityKind = crowdKindOf(car);
    setCrowdKindReady(entityKind, true);
    try {
      draw.mount?.(state);
      expect(draw.status(0)?.state).toBe("loading");
      draw.frame?.(state, 0);
      expect(draw.counts().unavailable).toBe(201);
      await preloadSceneModel(car.url);
      expect(draw.status(0)).toEqual({ state: "ready", capacity: 200 });
      expect(draw.status(0)).toBe(draw.status(1));

      draw.frame?.(state, 0);
      expect(draw.counts()).toEqual({ drawn: 200, owned: 0, culled: 0, overflow: 1, unavailable: 0 });
      const omitted: [string, string][] = [];
      draw.forEachOmitted((id, reason) => omitted.push([id, reason]));
      expect(omitted).toEqual([["car-200", "overflow"]]);
      const [paint, glass] = meshes();
      expect(meshes()).toHaveLength(2);
      expect(paint!.instanceMatrix).toBe(glass!.instanceMatrix);
      expect(paint!.count).toBe(200);
      expect(glass!.count).toBe(200);
      for (const mesh of meshes()) {
        expect(mesh.castShadow && mesh.receiveShadow).toBe(true);
        expect((mesh.material as THREE.Material[]).filter((material) => material.visible)).toHaveLength(1);
      }
      const red = new THREE.Color();
      const blue = new THREE.Color();
      paint!.getColorAt(0, red);
      paint!.getColorAt(1, blue);
      expect(red.getHexString()).toBe("ff0000");
      expect(blue.getHexString()).toBe("0000ff");
      expect(glass!.instanceColor).toBeNull();

      const pointer = createPointerService();
      pointer.bind({ scene, camera, width: 100, height: 100 });
      scene.updateMatrixWorld(true);
      camera.position.x = 10;
      camera.updateMatrixWorld(true);
      expect(pointer.worldHitCenter()?.entity).toBe("car-0");
      const matrix = new THREE.Matrix4();
      paint!.getMatrixAt(0, matrix);
      expect(matrix.elements[13]).toBeCloseTo(3);

      camera.position.x = 1000;
      owned.add("car-0");
      traffic.remove("car-1");
      traffic.tick(1 / 60);
      draw.frame?.(state, 1 / 60);
      expect(draw.counts()).toEqual({ drawn: 199, owned: 1, culled: 0, overflow: 0, unavailable: 0 });
      const ids: string[] = paint!.userData[POINTER_ENTITY_INSTANCES_KEY];
      expect(ids).not.toContain("car-0");
      expect(ids).not.toContain("car-1");
      expect(ids).toContain("car-200");
      expect(ids).toHaveLength(199);
      expect(glass!.userData[POINTER_ENTITY_INSTANCES_KEY]).toBe(ids);
      paint!.getMatrixAt(ids.indexOf("car-2"), matrix);
      const pose = traffic.car("car-2")!;
      expect(matrix.elements[12]).toBeCloseTo(pose.position[0]);
      expect(matrix.elements[0]).toBeCloseTo(Math.cos(pose.heading));

      camera.position.x = -2000;
      draw.frame?.(state, 0);
      expect(draw.counts().culled).toBe(199);
      expect(paint!.count).toBe(0);
      expect(ids).toHaveLength(0);
    } finally {
      draw.dispose?.(state);
      traffic.dispose();
      expect(crowdKindReady(entityKind)).toBe(true);
      setCrowdKindReady(entityKind, false);
    }
    expect(meshes()).toHaveLength(0);
    expect(draw.status(0)?.state).toBe("unmounted");
  });

  test("reports invalid configuration and failed loads without mounting a partial batch", async () => {
    const { state, meshes } = sceneFrame();
    const traffic = fleet(1);
    const opts = { getTraffic: () => traffic, modelIndex: () => 1, models: [{ ...car, hiddenNodes: ["wheel"] }, { url: encode({ asset: { version: "1.0" } }) }] } as const;
    expect(() => createTrafficDraw({ ...opts, capacityPerKind: 0 })).toThrow(RangeError);
    const draw = createTrafficDraw({ ...opts, capacityPerKind: 200 });
    try {
      expect(draw.status(0)?.state).toBe("failed");
      expect(draw.status(2)).toBeUndefined();
      draw.mount?.(state);
      await preloadSceneModel(opts.models[1]!.url).catch(() => {});
      await Promise.resolve();
      expect(draw.status(1)?.state).toBe("failed");
      draw.frame?.(state, 0);
      expect(draw.counts().unavailable).toBe(1);
      expect(meshes()).toHaveLength(0);
    } finally {
      draw.dispose?.(state);
      traffic.dispose();
    }
  });

  test("disposing a draw before its bake resolves does not publish readiness or meshes", async () => {
    const { state, meshes } = sceneFrame();
    const draw = createTrafficDraw({ models: [car], getTraffic: () => null, modelIndex: () => 0, capacityPerKind: 1 });
    draw.mount?.(state);
    draw.dispose?.(state);
    await preloadSceneModel(car.url);
    expect(draw.status(0)?.state).toBe("unmounted");
    expect(meshes()).toHaveLength(0);
  });

  test("a model loader fallback is unavailable rather than a ready box batch", async () => {
    const { state, meshes } = sceneFrame();
    const traffic = fleet(1);
    const url = "data:text/html,%3C!doctype%20html%3E%3Ctitle%3Emissing%3C/title%3E";
    const draw = createTrafficDraw({ models: [{ url }], getTraffic: () => traffic, modelIndex: () => 0, capacityPerKind: 1 });
    try {
      draw.mount?.(state);
      const loaded = await preloadSceneModel(url);
      expect(loaded.userData["jgengineFallback"]).toBe(true);
      await Bun.sleep(0);
      expect(draw.status(0)?.state).toBe("failed");
      draw.frame?.(state, 0);
      expect(draw.counts().unavailable).toBe(1);
      expect(meshes()).toHaveLength(0);
    } finally {
      draw.dispose?.(state);
      traffic.dispose();
      clearModelLoadFallbacks();
    }
  });

  test("the same layer can remount with fresh batches after a pending bake was disposed", async () => {
    const first = sceneFrame();
    const second = sceneFrame();
    const traffic = fleet(1);
    const draw = createTrafficDraw({ models: [car], getTraffic: () => traffic, modelIndex: () => 0, capacityPerKind: 1 });
    draw.mount?.(first.state);
    draw.dispose?.(first.state);
    try {
      draw.mount?.(second.state);
      expect(draw.status(0)?.state).toBe("loading");
      await preloadSceneModel(car.url);
      expect(draw.status(0)?.state).toBe("ready");
      draw.frame?.(second.state, 0);
      expect(first.meshes()).toHaveLength(0);
      expect(second.meshes()).toHaveLength(2);
      expect(draw.counts().drawn).toBe(1);
    } finally {
      draw.dispose?.(second.state);
      traffic.dispose();
    }
  });

  test("live tier distance culls cars inside the camera frustum", async () => {
    const { state, camera } = sceneFrame();
    camera.position.x = 0;
    const traffic = fleet(200);
    let distance = 120;
    const draw = createTrafficDraw({
      models: [car],
      getTraffic: () => traffic,
      modelIndex: () => 0,
      capacityPerKind: 200,
      culling: () => ({ ...DEFAULT_CULLING_SETTINGS, defaultMaxRenderDistance: distance }),
    });
    try {
      draw.mount?.(state);
      await preloadSceneModel(car.url);
      draw.frame?.(state, 0);
      expect(draw.counts()).toEqual({ drawn: 12, owned: 0, culled: 188, overflow: 0, unavailable: 0 });
      distance = 240;
      draw.frame?.(state, 0);
      expect(draw.counts()).toEqual({ drawn: 24, owned: 0, culled: 176, overflow: 0, unavailable: 0 });
    } finally {
      draw.dispose?.(state);
      traffic.dispose();
    }
  });

  test("the direct non-unit-scale matrix matches normal model placement", async () => {
    const { state, meshes } = sceneFrame();
    const traffic = fleet(1);
    const model = { ...car, scale: 2, y: 1, dims: { minY: -0.25, center: { x: 0.5, z: -0.75 }, footprint: { w: 2, d: 2 } } };
    const draw = createTrafficDraw({ models: [model], getTraffic: () => traffic, modelIndex: () => 0, capacityPerKind: 1, groundHeightAt: () => 2 });
    try {
      draw.mount?.(state);
      const gltf = await preloadSceneModel(car.url);
      draw.frame?.(state, 0);
      const actual = new THREE.Matrix4();
      meshes()[0]!.getMatrixAt(0, actual);
      const pose = traffic.car("car-0")!;
      const local = modelPlacementTransform(gltf.scene, model);
      const expected = new THREE.Matrix4().makeTranslation(pose.position[0], 2, pose.position[2])
        .multiply(new THREE.Matrix4().makeRotationY(pose.heading))
        .multiply(new THREE.Matrix4().makeTranslation(...local.position))
        .multiply(new THREE.Matrix4().makeScale(local.scale, local.scale, local.scale));
      for (const [index, component] of expected.elements.entries()) expect(actual.elements[index]).toBeCloseTo(component);
    } finally {
      draw.dispose?.(state);
      traffic.dispose();
    }
  });

  test.each(["reflected", "imported instances"] as const)("rejects %s instead of attaching a broken batch", async (unsupported) => {
    const gltf = structuredClone(carGltf);
    if (unsupported === "reflected") {
      Object.assign(gltf.nodes[0]!, { scale: [-1, 1, 1] });
    } else {
      const translation = new Float32Array([0, 0, 4]);
      gltf.buffers.push({ byteLength: translation.byteLength, uri: bufferUri(translation) });
      gltf.bufferViews.push({ buffer: 1, byteLength: translation.byteLength });
      gltf.accessors.push({ bufferView: 1, componentType: 5126, count: 1, type: "VEC3", min: [0, 0, 4], max: [0, 0, 4] });
      Object.assign(gltf, { extensionsUsed: ["EXT_mesh_gpu_instancing"] });
      Object.assign(gltf.nodes[0]!, { extensions: { EXT_mesh_gpu_instancing: { attributes: { TRANSLATION: 1 } } } });
    }
    const url = encode(gltf);
    const { state, meshes } = sceneFrame();
    const draw = createTrafficDraw({ models: [{ url }], getTraffic: () => null, modelIndex: () => 0, capacityPerKind: 1 });
    try {
      draw.mount?.(state);
      await preloadSceneModel(url);
      await Bun.sleep(0);
      expect(draw.status(0)).toMatchObject({ state: "failed", error: expect.objectContaining({ message: expect.stringContaining(unsupported) }) });
      expect(meshes()).toHaveLength(0);
    } finally {
      draw.dispose?.(state);
    }
  });

  test("fails placement with reflected models, invalid resolved height, or nonfinite offsets", async () => {
    const valid = { ...car, y: undefined };
    const models = [valid, { ...valid, scale: -1 }, { ...valid, targetHeight: 0 }, { ...valid, y: Infinity }];
    const { state, meshes } = sceneFrame();
    const draw = createTrafficDraw({ models, getTraffic: () => null, modelIndex: () => 0, capacityPerKind: 1 });
    try {
      draw.mount?.(state);
      await preloadSceneModel(car.url);
      await Bun.sleep(0);
      expect(draw.status(0)?.state).toBe("ready");
      for (let index = 1; index < models.length; index++) {
        expect(draw.status(index)).toMatchObject({ state: "failed", error: expect.objectContaining({ message: expect.stringContaining("placement") }) });
      }
      expect(meshes()).toHaveLength(carGltf.materials.length);
    } finally {
      draw.dispose?.(state);
    }
  });

  test("preserves tangent and secondary UV data, but rejects a vertex-colour model", async () => {
    const { state, meshes } = sceneFrame();
    const uv = [0, 0.5, 0.5, 1, 1, 0];
    const tangent = [1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1];
    const surface = surfaceModel([["TEXCOORD_1", "VEC2", uv], ["TANGENT", "VEC4", tangent]]);
    const coloured = surfaceModel([["COLOR_0", "VEC3", [1, 0, 0, 0, 1, 0, 0, 0, 1]]]);
    const draw = createTrafficDraw({ models: [surface, coloured], getTraffic: () => null, modelIndex: () => 0, capacityPerKind: 1 });
    try {
      draw.mount?.(state);
      await Promise.all([preloadSceneModel(surface.url), preloadSceneModel(coloured.url)]);
      await Bun.sleep(0);
      expect(draw.status(0)?.state).toBe("ready");
      expect(draw.status(1)).toMatchObject({ state: "failed", error: expect.objectContaining({ message: expect.stringContaining("color") }) });
      const geometry = meshes()[0]!.geometry;
      expect(Array.from(geometry.getAttribute("uv1").array.slice(0, uv.length))).toEqual(uv);
      expect(Array.from(geometry.getAttribute("tangent").array.slice(0, tangent.length))).toEqual(tangent);
    } finally {
      draw.dispose?.(state);
    }
  });

  test("rejects normal maps added to tangentless slots without rejecting overrides of authored tangent slots", async () => {
    const { state, meshes } = sceneFrame();
    const source = surfaceModel([["TANGENT", "VEC4", [1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1]]]);
    const normal = { normal: "data:image/png;base64,dHJhZmZpYy1ub3JtYWw=" };
    const models = ["Glass", "Paint"].map((slot) => ({ ...source, material: { materials: [slot], maps: normal } }));
    const draw = createTrafficDraw({ models, getTraffic: () => null, modelIndex: () => 0, capacityPerKind: 1 });
    const texture = new THREE.Texture();
    const previous = MaterialTextureLoader.prototype.load;
    MaterialTextureLoader.prototype.load = (_url, onLoad) => onLoad?.(texture);
    try {
      draw.mount?.(state);
      await preloadSceneModel(source.url);
      await Bun.sleep(0);
      expect(draw.status(0)).toMatchObject({ state: "failed", error: expect.objectContaining({ message: expect.stringContaining("derived tangents") }) });
      expect(draw.status(1)?.state).toBe("ready");
      expect(meshes()).toHaveLength(1);
      const paint = (meshes()[0]!.material as THREE.MeshStandardMaterial[]).find((material) => material.name === "Paint");
      expect(paint?.normalMap).toBeInstanceOf(THREE.Texture);
    } finally {
      draw.dispose?.(state);
      MaterialTextureLoader.prototype.load = previous;
      texture.dispose();
    }
  });
});
