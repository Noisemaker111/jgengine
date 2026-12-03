/** @jsxImportSource @jgengine/core/ui/jsx */
import { bindingLabel, type ActionCodes, type ActionCodesMap } from "@jgengine/core/input/actionBindings";

interface KeybindRow {
  action: string;
  codes: string;
  mode: "press" | "hold" | "toggle";
}

function flattenCodes(codes: ActionCodes): { codes: string; mode: "press" | "hold" | "toggle" }[] {
  if (Array.isArray(codes)) {
    return [{ codes: codes.map((code) => bindingLabel(code)).join(" / "), mode: "press" }];
  }
  const modes = codes as { hold?: readonly string[]; toggle?: readonly string[] };
  const result: { codes: string; mode: "press" | "hold" | "toggle" }[] = [];
  if (modes.hold !== undefined && modes.hold.length > 0) {
    result.push({ codes: modes.hold.map((code) => bindingLabel(code)).join(" / "), mode: "hold" });
  }
  if (modes.toggle !== undefined && modes.toggle.length > 0) {
    result.push({ codes: modes.toggle.map((code) => bindingLabel(code)).join(" / "), mode: "toggle" });
  }
  return result;
}

function keybindRows(input: ActionCodesMap | undefined): KeybindRow[] {
  const rows: KeybindRow[] = [];
  for (const [action, codes] of Object.entries(input ?? {})) {
    const entries = flattenCodes(codes);
    for (const entry of entries) rows.push({ action, ...entry });
  }
  return rows;
}

export function KeysPanel({ input }: { input: ActionCodesMap | undefined }) {
  const rows = keybindRows(input);
  if (rows.length === 0) return <div style={{ color: "#a3a3a3" }}>This game declares no keybinds.</div>;
  return (
    <div className="jg-devtools-scroll jg-devtools-stack" style={{ maxHeight: "16rem", "--jg-devtools-gap": "0.125rem", overflow: "auto" }}>
      {rows.map((row, index) => (
        <div key={index} style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: "0.75rem" }}>
          <span style={{ color: "#d4d4d4" }}>{row.action}</span>
          <span style={{ fontFamily: "ui-monospace, SFMono-Regular, Consolas, monospace", color: "#f5f5f5" }}>
            {row.codes}
            {row.mode !== "press" ? <span style={{ marginLeft: "0.25rem", fontSize: "9px", textTransform: "uppercase", color: "#737373" }}>{row.mode}</span> : null}
          </span>
        </div>
      ))}
    </div>
  );
}
