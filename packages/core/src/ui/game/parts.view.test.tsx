/** @jsxImportSource @jgengine/core/ui/jsx */
import { expect, test } from "bun:test";
import { Root } from "../jsx/reconciler";
import type { ReactNode } from "../jsx";
import { RuneViewport } from "../rune/elements.view";
import { nativeSpec, nativeTreeHost, RuneNode, visibleNativeNodes, type RuneTreeSink } from "../rune/nativeTree";
import { GameProvider } from "../provider.view";
import { createGameContext } from "../../runtime/gameContext";
import { defineGameDefinition } from "../../game/defineGame";
import { FramedMeter, GameButton, GameSkinRoot, Plate } from "./parts.view";
import { PREVIEW_DINER_SKIN } from "./gameUiPreview.view";

function mount(children: ReactNode) {
  const ctx = createGameContext({ definition: defineGameDefinition({ name: "kit", multiplayer: "off", persist: false, lifecycle: "always-live" }), player: { userId: "p", isNew: true } });
  const played: string[] = [], commands: string[] = [];
  ctx.game.audio.play = ((id: string) => { played.push(id); }) as typeof ctx.game.audio.play;
  ctx.game.commands.define("kit.go", { apply: () => { commands.push("kit.go"); } });
  const container = new RuneNode("container"), root = new Root(nativeTreeHost(() => {}), container);
  root.render(<GameProvider context={ctx}><RuneViewport width={377} height={812}><GameSkinRoot skin={PREVIEW_DINER_SKIN} context={ctx}>{children}</GameSkinRoot></RuneViewport></GameProvider>);
  const surface = container.children[0]!;
  const props = new Map<string, () => unknown>();
  const sink: RuneTreeSink = { setSpec: () => {}, bindNumber: () => 0, writeNumber: () => 0, bindText: () => ({ n: 0, u: [] }), bindProp: (id, field, read) => { props.set(`${id}:${field}`, read); return read(); } };
  return { surface, played, commands, props, spec: () => nativeSpec(surface, sink) };
}

const pressables = (surface: RuneNode) => visibleNativeNodes(surface).filter(n => n.props.onPress !== undefined);

test("a button runs its command and confirms; a locked one denies and runs nothing", () => {
  const open = mount(<GameButton label="Open" tone="primary" command={{ name: "kit.go" }} />);
  pressables(open.surface)[0]!.props.onPress!();
  expect(open.commands).toEqual(["kit.go"]);
  expect(open.played).toEqual(["ui.confirm"]);

  let ran = 0;
  const locked = mount(<GameButton label="Locked" detail="Needs $200" disabled command={{ name: "kit.go" }} run={() => { ran++; }} />);
  pressables(locked.surface)[0]!.props.onPress!();
  expect(locked.commands).toEqual([]);
  expect(ran).toBe(0);
  expect(locked.played).toEqual(["ui.deny"]);
});

test("a meter's fill follows the game's getter at its leaf", () => {
  let hp = 80;
  const meter = mount(<FramedMeter value={() => hp} max={() => 100} color="#ff0000" />);
  meter.spec();
  const widths = [...meter.props.entries()].filter(([key]) => key.endsWith(":width")).map(([, read]) => read);
  const fractions = () => widths.map(read => (read() as { fraction: number }).fraction);
  expect(fractions()).toContain(0.8);
  hp = 30;
  expect(fractions()).toContain(0.3);
});

test("parts need a skin root", () => {
  const container = new RuneNode("container"), root = new Root(nativeTreeHost(() => {}), container);
  expect(() => root.render(<Plate>x</Plate>)).toThrow("GameSkinRoot");
});
