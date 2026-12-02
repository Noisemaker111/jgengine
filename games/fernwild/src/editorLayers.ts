import { normalizeEditorLayers, type EditorDocument } from "@jgengine/core/editor/index";
import { GRASS_FIELD_KIND, type GrassMeta } from "@jgengine/core/grass/grassKind";

import sceneJson from "./editor.scene.json";

/**
 * The authored scene for this game — spawn, props, and everything you place later (paths, zones,
 * terrain, foliage). Edit it in the editor (F2+E; Ctrl+S saves back to editor.scene.json) instead
 * of hand-editing the JSON or hardcoding coordinates in game code.
 */
const document = normalizeEditorLayers(sceneJson as unknown as EditorDocument);

const WIRE_FIELD: GrassMeta = {
  baseColor: "#383f40",
  tipColor: "#8ea59c",
  variegationColor: "#b17a4b",
  mixColor: "#777474",
  flowerColor: "#eec375",
  flowerColor2: "#91c4b9",
  variegation: 0.34,
  banding: 0.65,
  headShape: 1,
  curvature: 0.12,
  stiffness: 0.92,
  droop: 0.08,
  fold: 0.74,
};

export const editorLayers: EditorDocument = {
  ...document,
  volumes: document.volumes.map((volume) => volume.kind === GRASS_FIELD_KIND
    ? { ...volume, meta: { ...volume.meta, ...WIRE_FIELD } }
    : volume),
};
