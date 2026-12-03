import { defineFlow } from "@jgengine/core/play/flow";
import { marketProofControls } from "../marketProofControls";

export default defineFlow(null, {
  browser: true,
  async run(f) {
    const { phone, tap, go, downTo, dollars, close, openExchange, installCard, earnCash } = await marketProofControls(f);
    const role = await f.page("new URLSearchParams(location.search).get('proofRole')");
    const isHost = role === "host";
    await f.click("Join world");
    await f.click("Play as guest");
    await f.see("Choose your first job", { timeoutMs: 60000 });
    await installCard(isHost ? "Serve" : "Train");
    if (isHost) {
      await f.see("Choose a base model");
      await openExchange();
      await go("Compute", "Firm reservations");
      await go("Host", "Host GPU capacity");
      await dollars("Spot floor per slice in dollars", "2");
      await dollars("Full firm price in dollars", "40");
      await downTo("List capacity");
      await tap("List capacity");
      await f.see("CAPACITY LISTED");
      await f.wait(1000);
      await f.shot("llmville-capacity-host");
      return;
    }
    await f.see("Collect your first dataset");
    await earnCash();
    await close();
    await tap("Open GPU jobs");
    await tap("Collect data for Sprout 60 · slot 1");
    await close();
    await f.see("Assign your training GPU", { timeoutMs: 210000 });
    await openExchange();
    await go("Compute", "Firm reservations");
    await go("Interruptible", "Interruptible GPU time");
    await f.see("Bid floor: $2.00 per slice");
    await f.wait(1000);
    await f.shot(`llmville-capacity-${phone ? "phone" : "desktop"}-spot`);
    if (role === "spot") {
      await dollars("Spot bid per slice in dollars", "2");
      await downTo("Bid for spot time");
      await tap("Bid for spot time");
      await f.see("COMPLETED", { timeoutMs: 60000 });
      await f.see("Paid: $0.50");
      await f.wait(1000);
      await f.shot(`llmville-capacity-${phone ? "phone" : "desktop"}-spot-delivered`);
      return;
    }
    await go("Firm", "Firm reservations");
    await downTo("Reserve firm · $40.00");
    await tap("Reserve firm · $40.00");
    await f.see("Held: $40.00");
    await f.wait(1000);
    await f.shot(`llmville-capacity-${phone ? "phone" : "desktop"}-reserved`);
    await f.see("COMPLETED", { timeoutMs: 112000 });
    await f.see("Paid: $2.52");
    await f.see("Returned: $37.48");
    await f.wait(1000);
    await f.shot(`llmville-capacity-${phone ? "phone" : "desktop"}-delivered`);
  },
});
