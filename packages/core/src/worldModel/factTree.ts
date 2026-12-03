import { hashUnit } from "../random/rng";
import type { WorldFactValue } from "./worldModel";

type Bucket = Readonly<Record<string, WorldFactValue>>;
type Page = Readonly<Record<number, Bucket>>;
type Branch = Readonly<Record<number, Page>>;
/** @internal Sparse 32 × 32 × 16 index; a write copies one bucket and its path. */
export type FactTree = Readonly<Record<number, Branch>>;

const address = (key: string): number => (hashUnit(key) * 16_384) | 0;

/** @internal */
export function getFact(tree: FactTree, key: string): WorldFactValue | undefined {
  const hash = address(key);
  const bucket = tree[hash >>> 9]?.[(hash >>> 4) & 31]?.[hash & 15];
  return bucket !== undefined && Object.hasOwn(bucket, key) ? bucket[key] : undefined;
}

/** @internal */
export function setFact(tree: FactTree, key: string, value: WorldFactValue | undefined): FactTree {
  const hash = address(key);
  const a = hash >>> 9;
  const b = (hash >>> 4) & 31;
  const c = hash & 15;
  const branch = tree[a];
  const page = branch?.[b];
  const bucket = page?.[c];
  const before = bucket !== undefined && Object.hasOwn(bucket, key) ? bucket[key] : undefined;
  if (Object.is(before, value)) return tree;
  if (value !== undefined) {
    return { ...tree, [a]: { ...branch, [b]: { ...page, [c]: { ...bucket, [key]: value } } } };
  }
  const nextBucket = { ...bucket };
  delete nextBucket[key];
  const nextPage = { ...page, [c]: nextBucket };
  if (Object.keys(nextBucket).length === 0) delete nextPage[c];
  const nextBranch = { ...branch, [b]: nextPage };
  if (Object.keys(nextPage).length === 0) delete nextBranch[b];
  const nextTree = { ...tree, [a]: nextBranch };
  if (Object.keys(nextBranch).length === 0) delete nextTree[a];
  return nextTree;
}

/** @internal */
export function indexFacts(facts: Readonly<Record<string, WorldFactValue>>): FactTree {
  const tree: Record<number, Record<number, Record<number, Record<string, WorldFactValue>>>> = {};
  for (const key of Object.keys(facts)) {
    const hash = address(key);
    const branch = tree[hash >>> 9] ??= {};
    const page = branch[(hash >>> 4) & 31] ??= {};
    const bucket = page[hash & 15] ??= Object.create(null);
    bucket[key] = facts[key]!;
  }
  return tree;
}

/** @internal */
export function visitFacts(tree: FactTree, visit: (key: string, value: WorldFactValue) => void): void {
  for (const branch of Object.values(tree)) {
    for (const page of Object.values(branch)) {
      for (const bucket of Object.values(page)) {
        for (const key of Object.keys(bucket)) visit(key, bucket[key]!);
      }
    }
  }
}

/** @internal */
export function flatFacts(tree: FactTree): Record<string, WorldFactValue> {
  const facts: Record<string, WorldFactValue> = Object.create(null);
  visitFacts(tree, (key, value) => { facts[key] = value; });
  return { ...facts };
}
