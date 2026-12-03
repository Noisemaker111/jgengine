/** @jsxImportSource @jgengine/core/ui/jsx */
export function ms(value: number): string {
  return `${value.toFixed(1)}ms`;
}

/**
 * One name/value line in a devtools panel; `alert` paints the value red.
 * @internal devtools panels only
 */
export function PanelStatRow({ name, value, alert }: { name: string; value: string; alert?: boolean }) {
  return (
    <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: "0.75rem" }}>
      <span style={{ color: "#a3a3a3" }}>{name}</span>
      <span style={{ fontFamily: "ui-monospace, SFMono-Regular, Consolas, monospace", fontVariantNumeric: "tabular-nums", color: alert === true ? "#f87171" : "#f5f5f5" }}>{value}</span>
    </div>
  );
}

export function SectionLabel({ children }: { children: string }) {
  return <div style={{ fontSize: "9px", fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.14em", color: "#737373" }}>{children}</div>;
}
