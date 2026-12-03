import { expect, test } from "bun:test";
import { hashUnit } from "../random/rng";
import { flatFacts, getFact, indexFacts, setFact } from "./factTree";

test("a fact edit shares every branch, page and bucket outside its path", () => {
  const before = indexFacts(Object.fromEntries(Array.from({ length: 50_000 }, (_, i) => [`thing-${i}.value`, i])));
  const key = "thing-0.value";
  const after = setFact(before, key, 50);
  const address = Math.floor(hashUnit(key) * 16_384);
  const a = address >>> 9;
  const b = (address >>> 4) & 31;
  const c = address & 15;
  const changed = <T>(from: Readonly<Record<number, T>>, to: Readonly<Record<number, T>>) =>
    Object.keys(from).map(Number).filter((i) => from[i] !== to[i]);
  expect(changed(before, after)).toEqual([a]);
  expect(changed(before[a]!, after[a]!)).toEqual([b]);
  expect(changed(before[a]![b]!, after[a]![b]!)).toEqual([c]);
  expect(getFact(before, key)).toBe(0);
  expect(getFact(after, key)).toBe(50);
  expect(setFact(after, key, 50)).toBe(after);
});

test("a colliding key survives a delete, and names inherited from Object are still facts", () => {
  const address = (key: string) => Math.floor(hashUnit(key) * 16_384);
  const seen = new Map<number, string>();
  let first = "";
  let second = "";
  for (let i = 0; i <= 16_384; i += 1) {
    const key = `fact-${i}`;
    const collision = seen.get(address(key));
    if (collision !== undefined) {
      first = collision;
      second = key;
      break;
    }
    seen.set(address(key), key);
  }
  const before = indexFacts({ [first]: 1, [second]: 2, ["__proto__"]: true, constructor: "fact" });
  const after = setFact(before, first, undefined);
  expect(flatFacts(after)).toEqual({ [second]: 2, ["__proto__"]: true, constructor: "fact" });
  expect(getFact(before, first)).toBe(1);
  expect(getFact(after, first)).toBeUndefined();
  expect(getFact(after, "toString")).toBeUndefined();
});
