import { expect, test } from "bun:test";
import { runSuiteProof } from "@jgengine/core/suite/runSuiteProof.view";
import proof from "../proofs/legacy/boardwalk-courier.proof";

test("the archived courier campaign still completes its saved parcel route", async () => {
  const { report } = await runSuiteProof(proof);
  expect(report.ok).toBe(true);
}, 30_000);
