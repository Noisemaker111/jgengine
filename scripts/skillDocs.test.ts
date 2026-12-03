import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { Glob } from "bun";

// The skills ship to SDK users (`jgengine skills`, `npx skills`). These hold what breaks for them.
const root = join(import.meta.dir, "..");
const skillsRoot = join(root, ".claude", "skills");
const skillDirs = readdirSync(skillsRoot).filter((name) => existsSync(join(skillsRoot, name, "SKILL.md"))).sort();

describe("skill docs", () => {
  test("repository-only guidance points to existing root scripts and local links", () => {
    const rootScripts = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).scripts as Record<string, string>;
    const guides = [
      "AGENTS.md",
      "CLAUDE.md",
      ...new Glob(".claude/commands/*.md").scanSync({ cwd: root }),
      ...["improve", "workflow"].map((name) => `.claude/skills/${name}/SKILL.md`),
    ];
    const problems = new Set<string>();
    for (const guide of guides) {
      const path = join(root, guide);
      const markdown = readFileSync(path, "utf8");
      for (const [, script] of markdown.matchAll(/\x60bun run ([\w:-]+)(?=[\s\x60])/g)) {
        if (script !== undefined && !Object.hasOwn(rootScripts, script)) {
          problems.add(`${guide}: bun run ${script} is not in the root package.json`);
        }
      }
      const links = [
        ...markdown.matchAll(/\]\(([^\s()]+)\)/g),
        ...markdown.matchAll(/^@([^\s]+\.md)$/gm),
      ];
      for (const [, link] of links) {
        if (link === undefined || /^(?:[\w+.-]+:|\/)/.test(link)) continue;
        const [name, anchor] = link.split("#");
        const target = name ? join(dirname(path), name) : path;
        if (!existsSync(target)) {
          problems.add(`${guide}: missing link target ${link}`);
        } else if (anchor && target.endsWith(".md")) {
          const headings = [...readFileSync(target, "utf8").matchAll(/^#{1,6} +(.+?) *#*$/gm)]
            .map(([, title]) => title?.toLowerCase().replace(/[^\p{L}\p{N}_ -]/gu, "").replaceAll(" ", "-"));
          if (!headings.includes(anchor)) problems.add(`${guide}: missing link anchor ${link}`);
        }
      }
    }
    expect([...problems].sort()).toEqual([]);
  });

  // Installers parse frontmatter as strict YAML and silently skip a skill that fails or is misnamed.
  test("every SKILL.md has YAML frontmatter whose name is its folder", () => {
    const problems: string[] = [];
    for (const name of skillDirs) {
      const raw = readFileSync(join(skillsRoot, name, "SKILL.md"), "utf8");
      if (raw.charCodeAt(0) === 0xfeff) problems.push(`${name}: starts with a UTF-8 BOM`);
      const frontmatter = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1];
      if (frontmatter === undefined) {
        problems.push(`${name}: no frontmatter`);
        continue;
      }
      try {
        const fields = Bun.YAML.parse(frontmatter) as Record<string, unknown> | null;
        if (fields?.["name"] !== name) problems.push(`${name}: frontmatter name is ${JSON.stringify(fields?.["name"])}`);
      } catch (error) {
        problems.push(`${name}: frontmatter is not valid YAML (${(error as Error).message}); quote values containing ": "`);
      }
    }
    expect(problems).toEqual([]);
  });

  test("every @jgengine/* path a hand-written skill doc names exists", () => {
    const allowed = new Set(["@jgengine/core/CHANGELOG", "@jgengine/ui/dist", "@jgengine/shell/dist"]);
    const resolves = (pkg: string, sub: string): boolean => {
      const base = join(root, "packages", pkg, "src", sub);
      return [`${base}.ts`, `${base}.tsx`, join(base, "index.ts"), base, join(root, "packages", pkg, `${sub}.md`)].some(existsSync);
    };
    const missing = new Set<string>();
    for (const file of new Glob("**/*.md").scanSync({ cwd: skillsRoot, absolute: true })) {
      if (basename(file) === "api.md" || basename(file) === "capabilities.md") continue;
      for (const match of readFileSync(file, "utf8").matchAll(/@jgengine\/(core|ui|shell|ws|node|sql|convex|assets|github|jgengine)\/[A-Za-z0-9_/]+(?:\.(?:view|draw))?(?:\.css)?/g)) {
        const ref = match[0];
        const [, pkg, ...rest] = ref.split("/");
        if (!allowed.has(ref) && pkg !== undefined && !resolves(pkg, rest.join("/"))) missing.add(ref);
      }
    }
    expect([...missing]).toEqual([]);
  });
});
