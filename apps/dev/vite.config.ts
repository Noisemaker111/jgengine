import { existsSync, readdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import { defineConfig, searchForWorkspaceRoot, type Plugin, type ProxyOptions } from "vite";

import { parseDevProxyTable } from "../../packages/core/src/data/devProxy";
import { assetStoreRoot } from "../../packages/assets/src/assetStore";
import { tunableDiscoveryPlugin } from "../../packages/core/src/devtools/transformTunables";
import { devServerMarkerPlugin } from "../../scripts/devServerMarker";
import { npmNameOfFolder } from "../../scripts/packageNames";
import { startTextureCompression, viteProvisionRunner } from "../../games/shared/provisionAssets";
import { viteJgUiWasm } from "../../games/shared/viteJgUiWasm";
import { engineUiAliases } from "../../games/shared/viteEngineSource";
import { devReportPlugin } from "./devReportPlugin";
import { gamePublicPlugin } from "./gamePublicPlugin";

const src = (pkg: string) => fileURLToPath(new URL(`../../packages/${pkg}/src`, import.meta.url));
const game = (name: string) => fileURLToPath(new URL(`../../games/${name}/src`, import.meta.url));
const gamesDir = fileURLToPath(new URL("../../games", import.meta.url));
const studios = fileURLToPath(new URL("../../examples/studios/src", import.meta.url));
const registryUi = fileURLToPath(new URL("../../registry/jgengine", import.meta.url));

const devSaveModule = fileURLToPath(new URL("../../packages/node/src/devSavePlugin.ts", import.meta.url));

/**
 * The F2 save path (`@jgengine/node`'s `devSavePlugin`). It imports `@jgengine/core` by package name,
 * which only the running server's aliases resolve to source, so the server loads it rather than this
 * config file importing it.
 */
function devSave(servedDir: string | undefined): Plugin {
  return {
    name: "jgengine-dev-save-loader",
    apply: "serve",
    async configureServer(server) {
      const save = (await server.ssrLoadModule(devSaveModule)) as typeof import("../../packages/node/src/devSavePlugin");
      save.devSavePlugin(save.gamesSrcDir(gamesDir, servedDir)).configureServer(server);
    },
  };
}

/** Encode the games' KTX2 texture twins in the background; `gamePublicPlugin` serves each as it lands. */
function textureCompression(): Plugin {
  return {
    name: "jgengine-texture-compression",
    apply: "serve",
    configureServer() {
      startTextureCompression(gamesDir);
    },
  };
}

// Every workspace package resolves to its source, so the runner never needs a build. Keyed on the
// package's npm name, not its folder.
const packagesDir = fileURLToPath(new URL("../../packages", import.meta.url));
const packageAliases = readdirSync(packagesDir, { withFileTypes: true }).flatMap((entry) => {
  if (!existsSync(join(packagesDir, entry.name, "package.json"))) return [];
  const pkg = npmNameOfFolder(entry.name);
  if (!pkg.startsWith("@jgengine/")) return [];
  const index = join(src(entry.name), "index.ts");
  return [
    ...(existsSync(index) ? [{ find: new RegExp(`^${pkg}$`), replacement: index }] : []),
    { find: new RegExp(`^${pkg}/(.*)$`), replacement: `${src(entry.name)}/$1` },
  ];
});

const gameAliases = existsSync(gamesDir)
  ? readdirSync(gamesDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && existsSync(join(gamesDir, entry.name, "src/index.tsx")))
      .flatMap((entry) => [
        { find: new RegExp(`^@games/${entry.name}$`), replacement: `${game(entry.name)}/index.tsx` },
        { find: new RegExp(`^@games/${entry.name}/(.*)$`), replacement: `${game(entry.name)}/$1` },
      ])
  : [];

const shared = process.env["JGENGINE_DEV_SHARE"] === "1";
const devProxyTable = parseDevProxyTable(shared ? undefined : process.env.VITE_JGENGINE_DEV_PROXY);

// `bun run shoot <game> --game-dir <path>` serves one game from another checkout. Its files are
// outside the workspace root, so Vite's allow-list has to name them or every game-local import 403s.
const servedGameDir = shared ? undefined : process.env.VITE_JG_GAME_DIR;
const allowedRoots = [
  ...(shared
    ? [fileURLToPath(new URL(".", import.meta.url)), fileURLToPath(new URL("../../node_modules", import.meta.url)), fileURLToPath(new URL("../../native/wasm/jg-ui", import.meta.url)), assetStoreRoot(fileURLToPath(new URL("../..", import.meta.url))), packagesDir, studios, registryUi]
    : [searchForWorkspaceRoot(process.cwd())]),
  ...(existsSync(gamesDir) ? [realpathSync(gamesDir)] : []),
  ...(servedGameDir !== undefined && servedGameDir !== "" && existsSync(servedGameDir) ? [realpathSync(servedGameDir)] : []),
];

const devProxy: Record<string, string | ProxyOptions> = Object.fromEntries(
  Object.entries(devProxyTable).map(([routeName, target]) => [
    `/proxy/${routeName}`,
    {
      target,
      changeOrigin: true,
      rewrite: (path: string) => path.replace(new RegExp(`^/proxy/${routeName}`), ""),
    },
  ]),
);

export default defineConfig({
  ...(shared ? { envDir: false, envPrefix: [] } : {}),
  define: {
    "import.meta.env.VITE_JG_GAME_HAS_STYLE": JSON.stringify(servedGameDir !== undefined && servedGameDir !== "" && existsSync(join(servedGameDir, "src/style.css"))),
  },
  plugins: [devServerMarkerPlugin({ kind: "runner" }), tunableDiscoveryPlugin(), ...(shared ? [] : [devSave(servedGameDir), devReportPlugin()]), gamePublicPlugin(servedGameDir, gamesDir, shared), viteProvisionRunner(), textureCompression(), viteJgUiWasm(), tailwindcss()],
  clearScreen: false,
  // The engine UI runtime these names alias to is source: one module instance, never pre-bundled.
  optimizeDeps: { exclude: ["react", "react-dom", "react/jsx-runtime", "react/jsx-dev-runtime", "react-dom/client", "react-dom/server"] },
  // The engine UI runtime these names alias to is source: one module instance, never pre-bundled.
  build: {
    ...(shared ? { copyPublicDir: false } : {}),
    target: "es2022",
  },
  server: {
    host: true,
    proxy: devProxy,
    // A game served with --game-dir can sit outside this workspace; Vite's default allow-list
    // would 403 game-local assets (src/**/*.glb) imported by URL.
    fs: { allow: allowedRoots },
  },
  resolve: {
    // Games sit outside this workspace package.
    // Resolve their shared runtime dependencies from apps/dev so Bun's workspace
    // links are used even when the importing file lives under ../../games.
    dedupe: ["three"],
    extensions: [".ts", ".tsx", ".mjs", ".js", ".jsx", ".json"],
    alias: [
      ...engineUiAliases(),
      { find: /^@\/components\/ui\/(.*)$/, replacement: `${registryUi}/$1` },
      ...packageAliases,
      { find: /^@jgengine-examples\/studios$/, replacement: `${studios}/index.ts` },
      { find: /^@jgengine-examples\/studios\/(.*)$/, replacement: `${studios}/$1` },
      ...gameAliases,
    ],
  },
});
