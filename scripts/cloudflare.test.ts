import { expect, test } from "bun:test";

import { alchemyArgs, parseCloudflareArgs } from "./cloudflare";

test("a bare action targets production, plans never prompt and deploys never ask twice", () => {
  expect(alchemyArgs(parseCloudflareArgs(["plan"]))).toEqual(["plan", "--stage", "prod", "--no-input"]);
  expect(alchemyArgs(parseCloudflareArgs(["deploy", "try1", "--include", "Site"]))).toEqual(["deploy", "--stage", "try1", "--no-input", "--yes", "--include", "Site"]);
});

test("taking production down is refused; a throwaway stage can be destroyed", () => {
  expect(() => parseCloudflareArgs(["destroy"])).toThrow("Refused");
  expect(() => parseCloudflareArgs(["destroy", "prod"])).toThrow("Refused");
  expect(parseCloudflareArgs(["destroy", "try1"]).stage).toBe("try1");
});
