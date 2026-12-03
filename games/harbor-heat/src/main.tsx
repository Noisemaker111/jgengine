/** @jsxImportSource @jgengine/core/ui/jsx */
import { createRoot } from "@jgengine/core/ui/jsx/client.view";
import { GameHost } from "@jgengine/core/shell/GameHost.draw";
import { game } from "./pizza/game.config";

const root = document.getElementById("root");
if (root === null) throw new Error("missing #root");
createRoot(root).render(<GameHost playable={game} gameId="harbor-heat" editor={() => import("@jgengine/editor")} />);
