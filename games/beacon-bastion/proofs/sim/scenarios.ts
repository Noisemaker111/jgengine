import type { FlowKey } from "@jgengine/core/play/flow";
import type { ProofPlay, ProofSetup } from "@jgengine/core/suite/suiteProof";

import { game } from "../../src/game.config";
import { TOWER_IDS } from "../../src/game/entities/towers/catalog";
import { keep } from "../../src/game/keep";

/** What this game's probe reads. */
type Probe = ReturnType<NonNullable<NonNullable<typeof game.capture>["probe"]>>;

/** A click on the street at ground point (x, z), as the pointer's build command receives it. */
export const at = (x: number, z: number) => ({ point: [x, 0, z] });

/** Main Street's two road bends nearest the town hall, where the opening crew stands. */
export const BEND: [number, number] = [0, 4];
export const CORNER: [number, number] = [-12, -3.2];

/** The hiring board's number key for a trade: 1 for the first worker on the board, 0 for the tenth. */
export function keyFor(kind: string): FlowKey {
  const slot = TOWER_IDS.indexOf(kind) + 1;
  if (slot < 1 || slot > 10) throw new Error(`${kind} has no number key on the hiring board`);
  return `Digit${slot % 10}` as FlowKey;
}

/** Hire a trade on a plot the way a player does: its number key, then a click on the plot. */
export async function hire(p: ProofPlay<Probe>, kind: string, [x, z]: [number, number]): Promise<void> {
  await p.press(keyFor(kind));
  await p.act("tower.build", at(x, z));
}

/** Setup's till: enough cash for anything the proof buys. */
export function richTill(s: ProofSetup<Probe>, cash = 5000): void {
  keep.of(s.ctx).set("keep.gold", cash);
}

/** Setup hires a trade on a plot and waits for them to clock in. */
export function staff(s: ProofSetup<Probe>, kind: string, [x, z]: [number, number]): void {
  s.press(keyFor(kind));
  const before = s.probe().towers;
  s.command("tower.build", at(x, z));
  s.waitFor((r) => r.towers > before, { timeoutMs: 20_000, note: `${kind} clocks in` });
}

/**
 * The page's storage, which the town's save path keeps every street in. A browser has it; a headless run
 * does not, so setup provides one. Like a browser's, it outlives a restart of the game.
 */
export function browserStorage(): void {
  if ("localStorage" in globalThis && globalThis.localStorage !== undefined) return;
  const items = new Map<string, string>();
  const storage = {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, String(value)),
    removeItem: (key: string) => void items.delete(key),
    clear: () => items.clear(),
    key: (index: number) => [...items.keys()][index] ?? null,
    get length() { return items.size; },
  };
  Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true, writable: true });
}
