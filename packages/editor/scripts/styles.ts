import { fileURLToPath } from "node:url";
import { Scanner } from "@tailwindcss/oxide";
import { compile } from "tailwindcss";

const scope = ":where([data-jg-editor], [data-jg-standalone-editor])";

async function compileEditorStyles(): Promise<string> {
  const compiler = await compile(await Bun.file(new URL("./editor.css", import.meta.url)).text(), {
    async loadStylesheet(id, base) {
      const path = fileURLToPath(import.meta.resolve(id));
      return { path, base, content: await Bun.file(path).text() };
    },
  });
  const sources = ["../src", ...["shell", "ui", "hud", "input", "devtools", "settings", "multiplayer"].map((dir) => `../../core/src/${dir}`)]
    .flatMap((dir) => {
      const base = fileURLToPath(new URL(dir, import.meta.url));
      return [
        { base, pattern: "**/*.{ts,tsx}", negated: false },
        { base, pattern: "**/*.test.{ts,tsx}", negated: true },
      ];
    });
  const css = compiler.build(new Scanner({ sources }).scan());
  const theme = /^  :root, :host \{\n([\s\S]*?)^  \}/m.exec(css)?.[1];
  const themeVariables = new Set(theme?.match(/--[\w-]+(?=:)/g));
  return css
    .replace(":root, :host {", `${scope} {`)
    .replace("*, ::before, ::after, ::backdrop {", `${scope} *, ${scope} ::before, ${scope} ::after, ${scope} ::backdrop {`)
    .replace(/(@keyframes |--animate-[\w-]+:\s*)(spin|ping|pulse|bounce)\b/g, "$1jg-editor-$2")
    .replaceAll("--tw-", "--jg-editor-tw-")
    .replace(/--[\w-]+/g, (name) => themeVariables.has(name) ? `--jg-editor-${name.slice(2)}` : name);
}

const css = await compileEditorStyles();
const target = Bun.file(new URL(process.argv.includes("--dist") ? "../dist/editor.css" : "../src/editor.css", import.meta.url));
if (process.argv.includes("--check")) {
  if (!await target.exists() || await target.text() !== css) {
    console.error("Editor stylesheet is stale. Run bun run gen editor-styles.");
    process.exitCode = 1;
  }
} else {
  await Bun.write(target, css);
}
