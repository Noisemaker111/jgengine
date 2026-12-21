import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, test } from "bun:test";

import { FRAME_GAMES, gameScope, playableGames, REPRESENTATIVE_GAME } from "./ci-scope";
import { SMOKE_GAMES } from "./smoke-games";

const FRAME_OWNERS = [
  "packages/core/src/render/postProcessing.ts",
  "packages/core/src/scene/objectStore.ts",
  "packages/core/src/sim/population.ts",
  "packages/core/src/ai/crowd.ts",
  "packages/core/src/nav/navCrowd.ts",
  "packages/core/src/physics/physicsWorld.ts",
  "packages/core/src/movement/solidObstacles.ts",
  "packages/core/src/runtime/simLoop.ts",
  "packages/core/src/time/simClock.ts",
  "packages/core/src/game/systemRuntime.ts",
  "packages/core/src/game/systemSchedule.ts",
];

const FAST_PATHS = [
  "README.md",
  "AGENTS.md",
  "changes/agent-lane-heavy-paths.md",
  ".claude/skills/jgengine-world/SKILL.md",
  "apps/web/src/routes/index.tsx",
  "packages/core/src/cards/cardPile.test.ts",
];

describe("game scope", () => {
  test("measures every game for every path the frame's own work runs through", () => {
    expect(FRAME_OWNERS.filter((path) => gameScope([path]).scope !== "full")).toEqual([]);
  });

  test("leaves docs and tests with no game job", () => {
    expect(FAST_PATHS.filter((path) => gameScope([path]).scope !== "none")).toEqual([]);
  });

  test("the one game list is every game folder with a web entry", () => {
    const entries = [...new Bun.Glob("games/*/src/index.tsx").scanSync({ cwd: fileURLToPath(new URL("..", import.meta.url)) })];
    const games = entries.map((entry) => entry.replaceAll("\\", "/").split("/")[1] ?? "").sort();
    expect([...FRAME_GAMES]).toEqual(games);
    expect(FRAME_GAMES).toContain(REPRESENTATIVE_GAME);
    // The ships-the-frame smoke set stays a subset, so folding it into the frame gate lost no game.
    for (const game of SMOKE_GAMES) expect(FRAME_GAMES).toContain(game);
  });

  test("a game folder without a web entry is not a playable game", () => {
    const root = mkdtempSync(join(tmpdir(), "playable-"));
    try {
      mkdirSync(join(root, "games", "shooter", "src"), { recursive: true });
      writeFileSync(join(root, "games", "shooter", "src", "index.tsx"), "");
      mkdirSync(join(root, "games", "notes"), { recursive: true });
      mkdirSync(join(root, "games", "racer", "src"), { recursive: true });
      writeFileSync(join(root, "games", "racer", "src", "index.tsx"), "");
      expect(playableGames(root)).toEqual(["racer", "shooter"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
