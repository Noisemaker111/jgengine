/** @jsxImportSource @jgengine/core/ui/jsx */
import { RuneView } from "@jgengine/core/ui/rune/primitives.view";

import type { IconName } from "./icons";
import type { EditorWorkspace } from "./layoutStore";
import { HEADER_HEIGHT, STATUS_BAR_HEIGHT, WORKSPACE_RAIL_WIDTH, EditorRuneButton, editorRuneTheme } from "./runeChrome";

const C = editorRuneTheme.colors;

interface RailEntry {
  id: EditorWorkspace;
  label: string;
  icon: IconName;
  /** False renders the mode as a visibly disabled, planned workspace. */
  supported: boolean;
}

/** Rail order and support map. Unsupported modes are visible but disabled — never fake panels. */
export const WORKSPACES: readonly RailEntry[] = [
  { id: "scene", label: "Scene", icon: "cube", supported: true },
  { id: "terrain", label: "Terrain", icon: "terrain", supported: true },
  { id: "assets", label: "Assets", icon: "image", supported: true },
  { id: "materials", label: "Materials", icon: "sphere", supported: true },
  { id: "scripting", label: "Scripting", icon: "script", supported: true },
  { id: "animation", label: "Animation", icon: "film", supported: true },
  { id: "audio", label: "Audio", icon: "audio", supported: false },
  { id: "lighting", label: "Lighting", icon: "bulb", supported: true },
  { id: "ai", label: "AI", icon: "sparkle", supported: true },
  /** Presence/session inspection over host-supplied snapshot + game adapter config — never fabricated. */
  { id: "multiplayer", label: "Network", icon: "network", supported: true },
];

/**
 * Narrow left workspace rail. Supported modes activate their home panels; planned modes are
 * disabled with an explanatory tooltip so nothing pretends to work.
 */
export function WorkspaceRail({
  active,
  onSelect,
}: {
  active: EditorWorkspace;
  onSelect: (workspace: EditorWorkspace) => void;
}) {
  return (
    <RuneView pin={[0, HEADER_HEIGHT, null, STATUS_BAR_HEIGHT]} variant="strip" width={WORKSPACE_RAIL_WIDTH} scroll gap={2}
      padding={[5, 2, 5, 2]} label="Workspaces" role="navigation">
      {WORKSPACES.map((entry) => {
        const selected = entry.id === active;
        return (
          <EditorRuneButton key={entry.id} layout="stack" label={entry.label} icon={entry.icon}
            accessibleLabel={entry.supported ? `${entry.label} workspace` : `${entry.label} workspace — planned`}
            tooltip={entry.supported ? `${entry.label} workspace` : `${entry.label} — planned workspace`}
            width={{ fraction: 1 }} height={36} gap={1} size={9} iconSize={15}
            color={selected ? C.cyan : C.subtle} active={selected}
            run={() => onSelect(entry.id)} disabled={!entry.supported}>
            {selected ? <RuneView pin={[0, 8, null, 8]} width={2} radius={1} fill="#22d3ee" /> : null}
          </EditorRuneButton>
        );
      })}
    </RuneView>
  );
}
