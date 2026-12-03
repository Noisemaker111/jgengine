/** @jsxImportSource @jgengine/core/ui/jsx */
import { useRef } from "@jgengine/core/ui/jsx";
import * as THREE from "three";

import type { WorldOverlayProps } from "@jgengine/core/game/playableGame";
import type { EngineDraw, EngineFrameState } from "@jgengine/core/frame/engineLoop.draw";
import { useEngineDraw } from "@jgengine/core/frame/useEngineDraw.draw";
import { runGenerator } from "@jgengine/core/generator/generator";
import { findSchemaPreset } from "@jgengine/core/generator/paramSchema";

import { plantedBeds } from "../base";
import { FLORA_GENERATOR, FLORA_SCHEMA } from "../flora";
import { floraDraws } from "./floraDraw";

/** The bed's soil stands this high; the crop grows up from it. */
const BED_TOP = 0.4;

/** A sprout's share of the grown crop, so a freshly planted chip already shows. */
const SPROUT = 0.15;

/** The circuitry growing in planted circuit beds: glowpod stalks that rise with the crop's growth. */
export function circuitCropsDraw(ctx: WorldOverlayProps["ctx"]): EngineDraw {
  const group = new THREE.Group();
  const sources = floraDraws(runGenerator(FLORA_GENERATOR, { ...findSchemaPreset(FLORA_SCHEMA, "circuit-crop")?.values, seed: "circuit-bed" }));
  const crops = new Map<string, THREE.Group>();
  const sync = () => {
    const beds = plantedBeds(ctx);
    const live = new Set(beds.map((bed) => bed.id));
    for (const [id, crop] of crops) {
      if (live.has(id)) continue;
      group.remove(crop);
      crops.delete(id);
    }
    for (const bed of beds) {
      let crop = crops.get(bed.id);
      if (crop === undefined) {
        crop = new THREE.Group();
        for (const source of sources) {
          const mesh = new THREE.Mesh(source.geometry, source.material);
          mesh.castShadow = source.castShadow ?? false;
          mesh.receiveShadow = source.receiveShadow ?? false;
          crop.add(mesh);
        }
        crops.set(bed.id, crop);
        group.add(crop);
      }
      crop.position.set(bed.at[0], bed.at[1] + BED_TOP, bed.at[2]);
      crop.scale.set(1, SPROUT + (1 - SPROUT) * bed.growth, 1);
    }
  };
  return {
    mount(state: EngineFrameState) {
      state.scene.add(group);
      sync();
    },
    frame() {
      sync();
    },
    dispose(state: EngineFrameState) {
      state.scene.remove(group);
      for (const source of sources) source.geometry.dispose();
    },
  };
}

export function CircuitCrops({ ctx }: WorldOverlayProps) {
  const latest = useRef(ctx);
  latest.current = ctx;
  useEngineDraw(() => circuitCropsDraw(latest.current), []);
  return null;
}
