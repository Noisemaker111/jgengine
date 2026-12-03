import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** The file at a game's root that says what the game is and what it uses. */
export const PROJECT_CONFIG_FILE = "jgengine.json";

/** What `jgengine create --template` starts a game from; `jgengine sync` keeps its shared files current. */
export const GAME_TEMPLATES = ["3d", "2d", "builder"] as const;
export type GameTemplate = (typeof GAME_TEMPLATES)[number];

/**
 * What an engine monorepo game writes about capabilities. Adoption is not written: it is read from
 * the game's imports.
 */
export interface CapabilityAnswers {
  /** Boot probes, by module, that prove an adopted system live on the running page. */
  probes?: Record<string, string[]>;
}

/**
 * What a game must prove, against the engine's game suite (`@jgengine/core/suite/suiteCatalog`): its
 * genres, the entries it cuts with the reason the score shows, and the entries it cannot simulate yet with
 * the file where that logic lives. `jgengine suite <id>` prints the score.
 */
export interface ProjectSuite {
  genres: string[];
  cut?: Record<string, string>;
  notSimulatable?: Record<string, string>;
}

/** One credited line in `jgengine.json`: a person, a studio, an asset pack, a tool. */
export interface ProjectCreditLine {
  label: string;
  detail?: string;
  href?: string;
}

/** The `credits` field of `jgengine.json`, in the shape the engine's credits screens read. */
export interface ProjectCredits {
  title?: string;
  sections: { heading: string; entries: ProjectCreditLine[] }[];
  notice?: string;
}

/**
 * A game's `jgengine.json`: the one place that says what the game is and uses. `jgengine create`
 * writes it and `jgengine sync` makes the game match it and the running engine.
 */
export interface ProjectConfig {
  /** The player-facing title. */
  name: string;
  /** Kebab-case id: the package name (`@games/<id>` in the engine monorepo). */
  id: string;
  /**
   * The template the game was created from. Sync rewrites that template's shared files (wiring,
   * page, tooling scripts, agent guide) from the running engine. No template: the game owns every
   * file and sync manages its engine packages only.
   */
  template?: GameTemplate;
  /** The scene editor wiring (`F2+E`); templates 3d and builder. Default true. */
  editor?: boolean;
  /** `@jgengine/*` packages the game runs on, without the scope, as npm names them: `["core", "assets"]`. */
  engine: string[];
  /** Template files this game rewrote and owns; sync leaves them alone. */
  owns?: string[];
  /** Engine monorepo games: boot probes (adoption itself is read from source). */
  capabilities?: CapabilityAnswers;
  /** Who made the game and what it uses; the main menu's Credits reads it. */
  credits?: ProjectCredits;
  /** The game's genres and answers for the game suite score. */
  suite?: ProjectSuite;
  /**
   * The asset pipeline's plan (`bun run games:provision build <id>` in the engine monorepo): which
   * model files under `public/` get simplified levels and baked impostors, and how. Read by
   * `games/shared/buildGameAssets.ts`; the runtime switch thresholds live in `visibility.meshLods`.
   */
  assetBuild?: Record<string, unknown>;
  /**
   * The game's server on Cloudflare (`@jgengine/cloudflare`): `entry` is the module, relative to the
   * game root, whose default export is `defineBackend(...)`. `jgengine dev` runs it locally with
   * Wrangler and `jgengine deploy --preview` deploys it as a preview Worker.
   */
  backend?: ProjectBackend;
}

/** The `backend` field of `jgengine.json`. */
export interface ProjectBackend {
  entry: string;
}

/** Read and validate `<dir>/jgengine.json`; throws with the field at fault. */
export function readProjectConfig(dir: string): ProjectConfig {
  const path = join(dir, PROJECT_CONFIG_FILE);
  if (!existsSync(path)) throw new Error(`no ${PROJECT_CONFIG_FILE} in ${dir} (jgengine create writes one)`);
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new Error(`${path} is not valid JSON (${error instanceof Error ? error.message : String(error)})`);
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error(`${path} must be a JSON object`);
  const config = raw as Partial<ProjectConfig>;
  if (typeof config.name !== "string" || config.name.trim() === "") throw new Error(`${path}: "name" must be the game's title`);
  if (typeof config.id !== "string" || !/^[a-z][a-z0-9-]*$/.test(config.id)) throw new Error(`${path}: "id" must be kebab-case`);
  if (config.template !== undefined && !GAME_TEMPLATES.includes(config.template)) {
    throw new Error(`${path}: "template" must be one of ${GAME_TEMPLATES.join(", ")}`);
  }
  if (!Array.isArray(config.engine) || config.engine.some((name) => typeof name !== "string" || name.startsWith("@"))) {
    throw new Error(`${path}: "engine" lists @jgengine packages without the scope, e.g. ["core", "assets"]`);
  }
  const folded = config.engine.filter((name) => name === "react" || name === "ui" || name === "shell");
  if (folded.length > 0) throw new Error(`${path}: "engine" names ${folded.map((name) => `@jgengine/${name}`).join(", ")}, which is part of @jgengine/core since 0.60; drop it`);
  if (config.editor !== undefined && typeof config.editor !== "boolean") throw new Error(`${path}: "editor" must be true or false`);
  if (config.editor === true && config.template === "2d") throw new Error(`${path}: the 2d template has no scene editor`);
  if (config.owns !== undefined && (!Array.isArray(config.owns) || config.owns.some((file) => typeof file !== "string"))) {
    throw new Error(`${path}: "owns" lists file paths`);
  }
  if (config.credits !== undefined && (typeof config.credits !== "object" || config.credits === null || !Array.isArray(config.credits.sections))) {
    throw new Error(`${path}: "credits" is { sections: [{ heading, entries: [{ label, detail?, href? }] }], notice? }`);
  }
  if (config.suite !== undefined) {
    const suite = config.suite;
    const reasons = (value: unknown): boolean =>
      value === undefined || (typeof value === "object" && value !== null && !Array.isArray(value) && Object.values(value).every((reason) => typeof reason === "string" && reason.trim() !== ""));
    if (typeof suite !== "object" || suite === null || !Array.isArray(suite.genres) || suite.genres.some((genre) => typeof genre !== "string") || !reasons(suite.cut) || !reasons(suite.notSimulatable)) {
      throw new Error(`${path}: "suite" is { genres: [...], cut?: { "<entry id>": "<reason>" }, notSimulatable?: { "<entry id>": "<file>: <why>" } }`);
    }
  }
  if (config.backend !== undefined) {
    const entry = (config.backend as { entry?: unknown } | null)?.entry;
    if (typeof config.backend !== "object" || config.backend === null || Array.isArray(config.backend) || Object.keys(config.backend).some((key) => key !== "entry") ||
        typeof entry !== "string" || !/\.(?:[cm]?[jt]s|tsx)$/.test(entry) || entry.startsWith("/") || /^[A-Za-z]:/.test(entry) || entry.split(/[\\/]/).some((part) => part === "..")) {
      throw new Error(`${path}: "backend" is { "entry": "<module inside the game whose default export is defineBackend(...)>" }, e.g. { "entry": "backend/index.ts" }`);
    }
  }
  return config as ProjectConfig;
}

/** The credits a new game starts with: the game, the engine and the starter art it ships with. */
export function starterCredits(name: string, art: boolean): ProjectCredits {
  return {
    sections: [
      { heading: name, entries: [{ label: name, detail: "game design and code" }] },
      { heading: "Engine", entries: [{ label: "JGengine", detail: "Apache-2.0", href: "https://github.com/Noisemaker111/jgengine" }] },
      ...(art
        ? [
            {
              heading: "3D models",
              entries: [
                { label: "KayKit", detail: "Kay Lousberg, CC0-1.0", href: "https://kaylousberg.com" },
                { label: "Quaternius", detail: "CC0-1.0", href: "https://quaternius.com" },
              ],
            },
          ]
        : []),
    ],
    notice: "Third-party art is CC0. Thank you for playing.",
  };
}

/** `jgengine.json` text in its fixed key order. */
export function renderProjectConfig(config: ProjectConfig): string {
  const ordered: ProjectConfig = {
    name: config.name,
    id: config.id,
    ...(config.template === undefined ? {} : { template: config.template }),
    ...(config.editor === undefined ? {} : { editor: config.editor }),
    engine: [...config.engine].sort(),
    ...(config.owns === undefined || config.owns.length === 0 ? {} : { owns: [...config.owns].sort() }),
    ...(config.capabilities === undefined ? {} : { capabilities: config.capabilities }),
    ...(config.credits === undefined ? {} : { credits: config.credits }),
    ...(config.suite === undefined ? {} : { suite: config.suite }),
    ...(config.assetBuild === undefined ? {} : { assetBuild: config.assetBuild }),
    ...(config.backend === undefined ? {} : { backend: config.backend }),
  };
  return `${JSON.stringify(ordered, null, 2)}\n`;
}
