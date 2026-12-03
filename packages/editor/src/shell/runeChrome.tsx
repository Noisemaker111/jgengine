/** @jsxImportSource @jgengine/core/ui/jsx */
import { renderToStaticMarkup } from "@jgengine/core/ui/jsx/markup";
import type { RuneTheme } from "@jgengine/core/ui/rune/primitives";
import { RuneAction, RuneGlyph, RuneLabel, type RuneActionProps } from "@jgengine/core/ui/rune/primitives.view";

import { Icon, type IconName } from "./icons";

export const APP_BAR_HEIGHT = 48;
export const SCENE_BAR_HEIGHT = 36;
export const HEADER_HEIGHT = APP_BAR_HEIGHT + SCENE_BAR_HEIGHT;
export const WORKSPACE_RAIL_WIDTH = 48;
export const STATUS_BAR_HEIGHT = 24;

export const editorRuneTheme = {
  colors: {
    bar: "#111318",
    strip: "#0e1014",
    line: "#ffffff14",
    ink: "#e5e7eb",
    subtle: "#a3a3a3",
    muted: "#858585",
    cyan: "#a5f3fc",
    green: "#34d399",
    amber: "#fbbf24",
    rose: "#fb7185",
  },
  text: { body: { size: 12, color: "#e5e7eb" } },
  variants: {
    appBar: { height: APP_BAR_HEIGHT, fill: "#111318", border: { width: 1, color: "#ffffff14" } },
    strip: { fill: "#0e1014", border: { width: 1, color: "#ffffff14" } },
    button: { fill: "#191d24", border: { width: 1, color: "#ffffff14" }, hover: "#252c36" },
    ghost: { hover: "#ffffff12" },
  },
  motion: { duration: 0, distance: 0, bounce: 0 },
} satisfies RuneTheme;

const artworkByIcon = new Map<IconName, string>();

type EditorRuneButtonProps = Omit<RuneActionProps, "label" | "color"> & {
  label?: string;
  accessibleLabel?: string;
  active?: boolean;
  icon?: IconName;
  iconSize?: number;
  color?: string;
};

export function EditorRuneButton({
  label, accessibleLabel, tooltip, active, icon, iconSize = 14, size = 12, color, children, ...props
}: EditorRuneButtonProps) {
  let artwork = icon === undefined ? undefined : artworkByIcon.get(icon);
  if (icon !== undefined && artwork === undefined) {
    artwork = renderToStaticMarkup(<Icon name={icon} size={16} transform="scale(1.5)" />);
    artworkByIcon.set(icon, artwork);
  }
  const ink = color ?? (active ? editorRuneTheme.colors.cyan : editorRuneTheme.colors.ink);
  const actionLabel = accessibleLabel ?? label ?? tooltip;
  return (
    <RuneAction
      variant="ghost" layout="row" items="center" justify="center" shrink={false}
      height={32} minWidth={28} radius={6} gap={5}
      {...(active ? { fill: "#164453", hover: "#205769" } : {})}
      {...props}
      {...(active === undefined ? {} : { pressed: active })}
      {...(actionLabel === undefined ? {} : { label: actionLabel })}
      {...(tooltip === undefined ? {} : { tooltip })}
      color={ink}
    >
      {artwork === undefined ? null : <RuneGlyph artwork={artwork} size={iconSize} shrink={false} />}
      {label === undefined ? null : <RuneLabel value={label} size={size} shrink={false} />}
      {children}
    </RuneAction>
  );
}
