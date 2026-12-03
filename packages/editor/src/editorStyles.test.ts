import { expect, test } from "bun:test";

const css = await Bun.file(new URL("./editor.css", import.meta.url)).text();

test("the editor bundle supplies scoped layout, theme variables, and responsive legacy panels without preflight", () => {
  const scope = ":where([data-jg-editor-surface])";
  expect(css).toContain(`${scope} .relative {\n    position: relative;`);
  expect(css).toContain(`${scope} .h-full {\n    height: 100%;`);
  expect(css).toContain(`@media (width >= 40rem) {\n    ${scope} .sm\\:flex {\n      display: flex;`);
  expect(css).toContain("var(--jg-editor-color-neutral-100)");
  expect(css).toContain("@property --jg-editor-tw-border-style");
  expect(css).toContain("--jg-editor-animate-pulse: jg-editor-pulse ");
  expect(css).toContain("@keyframes jg-editor-pulse {");
  expect(css).not.toMatch(/^\s*\.[^\n]*\{/m);
  expect(css).not.toMatch(/^\s*(?:html|body|:root|:host|\*\s*[,\{])/m);
  expect(css).not.toContain("@tailwind");
  expect(css).not.toContain("@import");
  expect(css).not.toMatch(/\[data-jg-editor(?:\]|=)/);
});
