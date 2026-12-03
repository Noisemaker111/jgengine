/** @jsxImportSource @jgengine/core/ui/jsx */
import { useSyncExternalStore } from "@jgengine/core/ui/jsx";

import { COLLISION_DEBUG_LAYERS, collisionDebug, type CollisionDebugLayer } from "./collisionDebug";

const LAYER_LABELS: Record<CollisionDebugLayer, string> = {
  hitboxes: "Damage hitboxes",
  bodies: "Physical bodies",
  projectiles: "Projectile paths",
  muzzles: "Muzzle / shot origins",
  aimLaser: "Aim laser (authoritative)",
};

export function ColPanel() {
  const state = useSyncExternalStore(
    collisionDebug.subscribe,
    () => collisionDebug.getState(),
    () => collisionDebug.getState(),
  );
  return (
    <div className="jg-devtools-stack" style={{ "--jg-devtools-gap": "0.5rem" }}>
      <div style={{ fontSize: "10px", color: "#737373" }}>
        F2+D world collision debugger · layers stay on when panel closes · zero cost when all off
      </div>
      <div style={{ display: "flex", gap: "0.25rem" }}>
        <button
          type="button"
          className="jg-devtools-button"
          onClick={() => collisionDebug.setAllLayers(true)}
        >
          All on
        </button>
        <button
          type="button"
          className="jg-devtools-button"
          onClick={() => collisionDebug.setAllLayers(false)}
        >
          All off
        </button>
      </div>
      <div className="jg-devtools-stack" style={{ "--jg-devtools-gap": "0.25rem" }}>
        {COLLISION_DEBUG_LAYERS.map((layer) => (
          <label key={layer} style={{ display: "flex", cursor: "pointer", alignItems: "center", gap: "0.5rem", color: "#e5e5e5" }}>
            <input
              type="checkbox"
              checked={state.layers[layer]}
              onChange={(event) => collisionDebug.setLayer(layer, event.target.checked)}
            />
            <span>{LAYER_LABELS[layer]}</span>
          </label>
        ))}
      </div>
      <div style={{ borderTop: "1px solid", borderColor: "#262626", paddingTop: "0.375rem", fontFamily: "ui-monospace, SFMono-Regular, Consolas, monospace", fontSize: "9px", color: "#737373" }}>
        hitbox pink · body cyan · muzzle red · laser lime · X damage · ○ solid · · miss
      </div>
    </div>
  );
}
