import { defineFlow } from "@jgengine/core/play/flow";
import { marketProofControls } from "../marketProofControls";

export default defineFlow(null, {
  browser: true,
  async run(f) {
    const { phone, tap, go, downTo, dollars, close, openExchange, installCard, earnCash } = await marketProofControls(f);
    const role = await f.page("new URLSearchParams(location.search).get('proofRole')");
    const quick = await f.page("new URLSearchParams(location.search).get('quick') === '1'");
    await f.click("Join world");
    await f.click("Play as guest");
    await f.see("Choose your first job", { timeoutMs: 60000 });
    if (role === "sell") {
      await go("Train", "Give your GPU a home");
      await tap("Shop for a rack");
      await tap("Buy 2-Slot GPU Rack");
      await close();
      await f.see("Place your rack");
      await openExchange();
      await go("Equipment", "Open equipment auctions");
      await go("Sell", "Sell from inventory");
      await tap("Rack");
      await tap("Select 2-Slot GPU Rack");
      if (quick) await tap("8 minutes");
      await dollars("Opening bid in dollars", "8");
      await tap("List equipment");
      await go("Activity", "Your equipment activity");
      await f.see("Opening bid: $8.00");
      await f.see("LISTED");
      await f.wait(1000);
      await f.shot("llmville-equipment-seller");
      return;
    }
    await installCard("Serve");
    await f.see("Choose a base model");
    await earnCash();
    await go("Equipment", "Open equipment auctions");
    await f.see("2-Slot GPU Rack");
    await f.see("2 GPU slots");
    const amount = role === "outbid" ? "12" : "8";
    await f.see(role === "outbid" ? "Next bid: at least $9.00" : "Next bid: at least $8.00");
    if (phone) {
      await downTo("Equipment bid in dollars");
      await f.shot("llmville-equipment-phone-bid");
    }
    await dollars("Equipment bid in dollars", amount);
    await downTo("Place equipment bid");
    await go("Place equipment bid", "You already have the leading bid.");
    await go("Activity", "Your equipment activity");
    await f.see(`Held: $${amount}.00`);
    await f.wait(1000);
    await f.shot(`llmville-equipment-${phone ? "phone" : "desktop"}-held`);
    if (role === "outbid" && quick) {
      await f.see("SETTLED", { timeoutMs: 520000 });
      await downTo("Claim equipment");
      await tap("Claim equipment");
      await f.see("CLAIMED");
      await f.wait(1000);
      await f.shot("llmville-equipment-phone-claimed");
    }
  },
});
