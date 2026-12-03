/** @jsxImportSource @jgengine/core/ui/jsx */
import { devtools } from "@jgengine/core/devtools/devtools";

export function LogsPanel() {
  const entries = devtools.logs.list().slice(-60);
  const colors: Record<string, string> = {
    error: "#f87171",
    warn: "#fcd34d",
    info: "#7dd3fc",
    log: "#d4d4d4",
  };
  return (
    <div className="jg-devtools-stack" style={{ "--jg-devtools-gap": "0.5rem" }}>
      <button
        type="button"
        className="jg-devtools-button"
        onClick={() => devtools.logs.clear()}
      >
        Clear
      </button>
      <div className="jg-devtools-scroll jg-devtools-stack" style={{ maxHeight: "16rem", "--jg-devtools-gap": "0.125rem", overflow: "auto", fontFamily: "ui-monospace, SFMono-Regular, Consolas, monospace", fontSize: "10px" }}>
        {entries.length === 0 ? <div style={{ color: "#a3a3a3" }}>No logs captured yet.</div> : null}
        {entries.map((entry, index) => (
          <div key={index} style={{ color: colors[entry.level] }}>
            <span style={{ color: "#737373" }}>{new Date(entry.at).toLocaleTimeString()} </span>
            {entry.message}
          </div>
        ))}
      </div>
    </div>
  );
}
