/** @jsxImportSource @jgengine/core/ui/jsx */
import * as THREE from "three";
import { EngineDrawMount } from "@jgengine/core/frame/useEngineDraw.draw";
import { loadDraw } from "@jgengine/core/frame/loadDraw.draw";
import { defineGenerator, generatorVariants } from "@jgengine/core/generator/generator";
import type { GeneratorPreview } from "@jgengine/core/generator/generatorPreview.view";
import { createRoot } from "@jgengine/core/ui/jsx/client.view";
import { VariantThumbnails } from "../src/shell/variantThumbnails.draw";

const delayed = Promise.withResolvers<string>();
const definition = defineGenerator({ id: "thumbnail-fixture", label: "Thumbnail", output: "test", schema: { fields: [] }, generate: () => null });
const variants = generatorVariants(definition, {}, { count: 2 });
const preview: GeneratorPreview = {
  frame: () => ({ target: [0, 0, 0], distance: 3 }),
  Component: ({ variant }) => <EngineDrawMount deps={[variant.index]} create={() => loadDraw({
    load: () => variant.index === 0 ? delayed.promise : Promise.resolve("#66bbff"),
    build: (color, parent) => {
      const geometry = new THREE.BoxGeometry(1, 1, 1);
      const material = new THREE.MeshBasicMaterial({ color });
      const mesh = new THREE.Mesh(geometry, material);
      parent.add(mesh);
      return () => { mesh.removeFromParent(); geometry.dispose(); material.dispose(); };
    },
  })} />,
};
const frames: (readonly string[] | null)[] = [];
Object.assign(window, { variantFixture: { frames, release: () => delayed.resolve("#ee5544") } });
createRoot(document.body).render(<VariantThumbnails definition={definition} variants={variants} preview={preview} onReady={images => frames.push(images)} />);
