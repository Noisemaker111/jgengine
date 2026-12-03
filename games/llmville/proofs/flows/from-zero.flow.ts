import { defineFlow } from "@jgengine/core/play/flow";

export default defineFlow(null, {
  browser: true,
  async run(f) {
    await f.click("Join world");
    await f.click("Play as guest");
    await f.see("Choose your first job", { timeoutMs: 60000 });
    await f.click("Train");
    await f.see("Give your GPU a home");
    await f.click("Change guide");
    await f.see("Choose your first job");
    await f.click("Serve");
    await f.click("Shop for a rack");
    await f.click("Buy 2-Slot GPU Rack");
    await f.click("Close tablet");
    await f.see("Place your rack");
  },
});
