import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "vite";
import { claudeCode } from "./adapters/claudeCode";
import { codex } from "./adapters/codex";
import { openCode } from "./adapters/opencode";
import { t3Code } from "./adapters/t3Code";
import { webhook } from "./adapters/webhook";
import { nodeFileHost } from "./nodeHost";
import { claudeFixture, codexFixture, openCodeFixture, PLANTED, readFeed, startVite, stopVites, t3Fixture, tempHome } from "./testFixtures";

// This detector is written independently of redact.ts on purpose: it must catch a leak even if the
// redactor's own patterns are wrong.
const KEY_LIKE = [
  /capy_[A-Za-z0-9]{20,}/,
  /\bsk-[A-Za-z0-9-]{20,}/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bxox[abprs]-[0-9A-Za-z-]{10,}/,
  /eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}/,
  /PRIVATE KEY/,
  /Bearer\s+[A-Za-z0-9._-]{16,}/,
];

function secretWindows(): string[] {
  const cores = [
    PLANTED.capy.slice(5),
    PLANTED.github.slice(4),
    PLANTED.openai.slice(8),
    PLANTED.aws.slice(4),
    PLANTED.slack.slice(5),
    PLANTED.jwt,
    PLANTED.pem.split("\n")[1]!,
    PLANTED.envOnly,
  ];
  return cores.flatMap((core) => Array.from({ length: core.length - 11 }, (_, i) => core.slice(i, i + 12)));
}

function leaks(output: string): string[] {
  const found = KEY_LIKE.filter((pattern) => pattern.test(output)).map(String);
  for (const window of secretWindows()) if (output.includes(window)) found.push(`planted fragment ${window}`);
  return found;
}

const homes: string[] = [];
const savedEnv = { ...process.env };
beforeAll(() => {
  process.env["CAPY_API_KEY"] = PLANTED.capy;
  process.env["MY_SERVICE_TOKEN"] = PLANTED.envOnly;
});
afterEach(async () => {
  await stopVites();
});
afterAll(() => {
  process.env = savedEnv;
  for (const home of homes) rmSync(home, { recursive: true, force: true });
});

function seededHome(): string {
  const home = tempHome();
  homes.push(home);
  claudeFixture(home, true);
  codexFixture(home, true);
  openCodeFixture(home, true);
  t3Fixture(home, true);
  return home;
}

describe("no secret leaves the module", () => {
  test("the detector catches every planted secret in raw fixture data", () => {
    const home = seededHome();
    const raw = [
      readFileSync(claudeFixture(home, true).file, "utf8"),
      readFileSync(codexFixture(home + "-c", true), "utf8"),
      JSON.stringify(PLANTED),
    ].join("\n");
    homes.push(home + "-c");
    expect(leaks(raw).length).toBeGreaterThanOrEqual(KEY_LIKE.length);
  });

  for (const text of [false, true]) {
    test(`emitted events, snapshots, notices and errors carry nothing key-like (text ${text ? "on" : "off"})`, async () => {
      const home = seededHome();
      const host = nodeFileHost(home);
      const options = { host, text, pollMs: 20, rescanMs: 20 };
      const url = await startVite([
        claudeCode(options),
        codex(options),
        openCode(options),
        t3Code(options),
        webhook({ source: "hook", token: "h".repeat(20), text }),
        { source: "broken", start: async () => { throw new Error(`401 from api.capy.ai with Authorization: Bearer ${PLANTED.capy} ${PLANTED.pem}`); } },
        { source: "noisy", start: (c) => c.notice(`retrying with ${PLANTED.github} and ${PLANTED.envOnly}`) },
      ]);
      const wrongToken = await fetch(`${url}/ingest/hook`, { method: "POST", headers: { authorization: `Bearer ${PLANTED.capy}` }, body: "{}" });
      const badBody = await fetch(`${url}/ingest/hook`, { method: "POST", headers: { authorization: `Bearer ${"h".repeat(20)}` }, body: `not json ${PLANTED.openai}` });
      const ingest = await fetch(`${url}/ingest/hook`, {
        method: "POST",
        headers: { authorization: `Bearer ${"h".repeat(20)}` },
        body: JSON.stringify([
          { type: "spawn", id: `hook:${PLANTED.aws}`, parentId: "hook", model: PLANTED.slack, kind: "agent", name: `agent ${PLANTED.capy}` },
          { type: "activity", id: `hook:${PLANTED.aws}`, parentId: "hook", model: null, activity: { kind: "tool_call", callId: PLANTED.jwt, name: "bash", label: `export GH=${PLANTED.github}` } },
          { type: "activity", id: `hook:${PLANTED.aws}`, parentId: "hook", model: null, activity: { kind: "reply_chunk", chars: 10, text: `${PLANTED.pem} ${PLANTED.envOnly}` } },
        ]),
      });
      expect(await ingest.json()).toEqual({ accepted: 3 });
      await Bun.sleep(200);
      const live = await readFeed(`${url}/feed`, 500);
      const second = await readFeed(`${url}/feed`, 200);

      const hello = live.frames[0];
      expect(hello?.t).toBe("hello");
      const ids = hello?.t === "hello" ? hello.entities.map((e) => e.id) : [];
      expect(ids).toEqual(expect.arrayContaining(["claude-code", "codex", "opencode", "t3-code", "hook", "broken", "noisy"]));
      expect(ids.filter((id) => id.includes(":")).length).toBeGreaterThanOrEqual(10);

      const output = [live.raw, second.raw, await wrongToken.text(), await badBody.text(), JSON.stringify([...wrongToken.headers, ...badBody.headers])].join("\n");
      expect(leaks(output)).toEqual([]);
    });
  }

  async function buildClient(main: string, env: string): Promise<string> {
    const root = tempHome();
    homes.push(root);
    writeFileSync(join(root, "index.html"), `<script type="module" src="./main.ts"></script>`);
    writeFileSync(join(root, "main.ts"), main);
    writeFileSync(join(root, ".env"), env);
    const { agents } = await import("./vite");
    await build({
      root,
      configFile: false,
      logLevel: "silent",
      resolve: { alias: { "@jgengine/agents": join(import.meta.dir, "index.ts") } },
      plugins: [agents()],
      build: { outDir: join(root, "dist"), minify: false },
    });
    const files = readdirSync(join(root, "dist"), { recursive: true }).map(String).filter((f) => f.endsWith(".js") || f.endsWith(".html"));
    expect(files.length).toBeGreaterThan(0);
    return files.map((f) => readFileSync(join(root, "dist", f), "utf8")).join("\n");
  }

  test("a client build that imports the package and enables the plugin bundles no key", async () => {
    const main = `import { connectAgentFeed } from "@jgengine/agents";\nconst feed = connectAgentFeed();\nfeed.client.on(() => document.title = String(feed.client.entities.size));\n`;
    const bundle = await buildClient(main, `CAPY_API_KEY=${PLANTED.capy}\nMY_SERVICE_TOKEN=${PLANTED.envOnly}\n`);
    expect(bundle).toContain("/__jgengine/agents/feed");
    expect(bundle).not.toMatch(/node:|process\.env|readFile|bun:sqlite|CAPY_API_KEY/);
    expect(leaks(bundle)).toEqual([]);

    const exposed = await buildClient(`${main}console.log(import.meta.env.VITE_CAPY_API_KEY);\n`, `VITE_CAPY_API_KEY=${PLANTED.capy}\n`);
    expect(leaks(exposed).length).toBeGreaterThan(0);
  });
});
