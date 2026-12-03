/** @jsxImportSource @jgengine/core/ui/jsx */
import * as THREE from "three";
import { useEffect, useMemo, useState } from "@jgengine/core/ui/jsx";
import { EngineHostProvider } from "@jgengine/core/frame/engineHost.draw";
import { createEngineLoop, type EngineLoop } from "@jgengine/core/frame/engineLoop.draw";
import { EngineSceneProvider } from "@jgengine/core/frame/useEngineDraw.draw";
import type { GeneratorDefinition, GeneratorVariant } from "@jgengine/core/generator/generator";
import type { GeneratorPreview } from "@jgengine/core/generator/generatorPreview.view";
import { useEngineRendererFactory } from "@jgengine/core/webgpu/engineRenderer.draw";

const thumbnailSize = 128;

export function VariantThumbnails({ definition, variants, preview, onReady }: {
  definition: GeneratorDefinition;
  variants: readonly GeneratorVariant[];
  preview: GeneratorPreview;
  onReady: (images: readonly string[] | null) => void;
}) {
  const factory = useEngineRendererFactory("webgl");
  const [target, setTarget] = useState<{ canvas: HTMLCanvasElement; loop: EngineLoop } | "unavailable" | null>(null);
  const count = variants.length;
  const scenes = useMemo(() => Array.from({ length: count }, () => {
    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#1c2127");
    scene.add(new THREE.HemisphereLight("#dfe9ff", "#4a4034", 0.9));
    return scene;
  }), [count]);
  useEffect(() => {
    if (factory === null) return;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = thumbnailSize;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = factory({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
    } catch {
      setTarget("unavailable");
      return;
    }
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    const loop = createEngineLoop({ canvas, renderer, frameloop: "never", dpr: 1 });
    setTarget({ canvas, loop });
    return () => loop.dispose();
  }, [factory]);
  useEffect(() => {
    if (target === "unavailable") { onReady(null); return; }
    if (target === null) return;
    const { canvas, loop } = target;
    const images = variants.map(() => "");
    const lights = scenes.map(scene => {
      const light = new THREE.DirectionalLight(0xffffff, 2.2);
      scene.add(light);
      return light;
    });
    const dirty = new Set<number>();
    const listening = new Map<THREE.Object3D, () => void>();
    let raf = 0;
    const draw = () => {
      raf = 0;
      const changed = [...dirty];
      dirty.clear();
      const stop = loop.add({
        priority: 1000,
        frame({ gl }) {
          for (const index of changed) {
            const variant = variants[index]!;
            const scene = scenes[index]!;
            const { target: [tx, ty, tz], distance } = preview.frame({ definition, variant });
            const d = Math.max(0.05, distance);
            lights[index]!.position.set(d * 0.6, d * 1.4, d * 0.3);
            const camera = new THREE.PerspectiveCamera(35, 1, Math.max(0.005, d * 0.01), d * 20);
            camera.position.set(tx + d * 0.72, ty + d * 0.42, tz + d * 0.72);
            camera.lookAt(tx, ty, tz);
            gl.render(scene, camera);
            images[index] = canvas.toDataURL("image/jpeg", 0.8);
          }
          onReady([...images]);
        },
      });
      try {
        loop.advance();
      } catch (error) {
        console.warn("[jgengine:editor] Could not render generator thumbnails.", error);
        onReady(null);
      } finally {
        stop();
      }
    };
    const queue = (index: number) => {
      dirty.add(index);
      if (raf === 0) raf = requestAnimationFrame(draw);
    };
    const disarm = (object: THREE.Object3D) => {
      listening.get(object)?.();
      listening.delete(object);
    };
    const observe = (object: THREE.Object3D, index: number) => {
      const add = ({ child }: { child: THREE.Object3D }) => {
        child.traverse(node => observe(node, index));
        queue(index);
      };
      const remove = ({ child }: { child: THREE.Object3D }) => {
        child.traverse(disarm);
        queue(index);
      };
      object.addEventListener("childadded", add);
      object.addEventListener("childremoved", remove);
      listening.set(object, () => {
        object.removeEventListener("childadded", add);
        object.removeEventListener("childremoved", remove);
      });
    };
    scenes.forEach((scene, index) => {
      scene.traverse(object => observe(object, index));
      queue(index);
    });
    return () => {
      cancelAnimationFrame(raf);
      for (const cleanup of listening.values()) cleanup();
      lights.forEach(light => {
        light.removeFromParent();
        light.dispose();
      });
    };
  }, [target, definition, variants, scenes, preview, onReady]);
  if (target === null || target === "unavailable") return null;
  const Preview = preview.Component;
  return <EngineHostProvider host={{ frame: target.loop.state }}>
    {variants.map((variant, index) => <EngineSceneProvider key={variant.index} parent={scenes[index]!}>
      <Preview key={JSON.stringify(variant.meta)} definition={definition} variant={variant} />
    </EngineSceneProvider>)}
  </EngineHostProvider>;
}
