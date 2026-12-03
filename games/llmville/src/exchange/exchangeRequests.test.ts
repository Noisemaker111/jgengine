import { expect, test } from "bun:test";
import type { ExchangeIntent } from "./exchange";
import { exchangeRequest } from "./exchangeRequests";

test("a lost equipment listing reply reuses its key after reopening Exchange", () => {
  const list: ExchangeIntent = { kind: "list-equipment", lot: { kind: "gpu", gpuId: "gpu_1" }, openingBidCents: 5000, durationCode: "quick" };
  const first = exchangeRequest("lab-a", list);
  const retry = exchangeRequest("lab-a", { ...list });
  const otherLab = exchangeRequest("lab-b", list);
  expect(retry.id).toBe(first.id);
  expect(otherLab.id).not.toBe(first.id);
  retry.resolve();
  const intentionalSecondListing = exchangeRequest("lab-a", list);
  expect(intentionalSecondListing.id).not.toBe(first.id);
  first.resolve();
  expect(exchangeRequest("lab-a", list).id).toBe(intentionalSecondListing.id);
  intentionalSecondListing.resolve();
  otherLab.resolve();
});
