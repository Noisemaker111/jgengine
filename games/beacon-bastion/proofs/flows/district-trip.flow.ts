import { defineFlow } from "@jgengine/core/play/flow";
import { game } from "../../src/game.config";

/**
 * A real district trip in the browser: open a day on Main Street, hold it for three stars, pick
 * Downtown Grid on the season map and clock in there. The trip saves the career, switches the scene
 * set, and clocks in with the same career. The next trip returns to Main Street on the same page,
 * which must rebind its own plots and roads. Reload only after the round trip, to prove Continue.
 */
export default defineFlow(game, {
  browser: true,
  state: "title",
  async run(f) {
    await f.waitForPage("(window.__jg?.nativeUi?.stats().frames ?? 0) > 0", { timeoutMs: 60000, note: "native Rune submitted a frame" });
    await f.see(/new day/i, { timeoutMs: 40000 });
    const main = await f.expect((p) => p.map === 0 && p.plots > 0, "the title stands on Main Street, the season's first district");
    const pageOrigin = await f.page("performance.timeOrigin");
    await f.click("New Day");
    await f.see(/time card/i);
    await f.click("Open Maple Street");
    await f.see(/open for business/i, { timeoutMs: 30000 });

    await f.command("run.stage", { mode: "held" });
    await f.see(/the street held/i, { timeoutMs: 30000, note: "the day is held at full attention" });
    await f.see(/clock in at downtown grid/i, { timeoutMs: 10000, note: "three stars on Main Street open Downtown, and the season map points the next day there" });
    await f.click("Clock in at Downtown Grid");
    await f.waitFor((p) => p.map === 1 && p.ended === 0, { timeoutMs: 120_000, note: "the game rebuilt on Downtown Grid and the next day is open" });
    await f.see(/open for business/i, { timeoutMs: 60000, note: "the new district's day offers its first wave" });
    await f.expect((p) => p.plots !== main.plots, "Downtown binds its own plots");
    await f.expect((p) => p.districts === 1 && p.dues > 0, "the same career came along: Main Street held, its dues in the hall");
    await f.expectPage("JSON.parse(localStorage.getItem('game-save:beacon-bastion:keep') ?? '{}').value?.systems?.campaign?.districts?.['main-street'] === 3", "the career was saved with Main Street's three stars before the trip");

    await f.command("buildTower1");
    await f.command("tower.build", { point: [-7, 0, 1] });
    await f.rpc({ method: "sim_advance", seconds: 5 });
    await f.waitFor((p) => p.towers >= 1, { timeoutMs: 20000, note: "a barista clocks in on Downtown's corner" });
    await f.rpc({ method: "sim_advance", seconds: 2 });
    const savedDay = "(JSON.parse(localStorage.getItem('game-save:beacon-bastion:keep') ?? '{}').value?.systems)";
    const savedWorker = `(() => { const day = ${savedDay}; return { map: day?.defense?.map, workers: Object.values(day?.world?.instances ?? {}).filter(worker => worker.ready).length }; })()`;
    await f.waitForPage(savedWorker, { value: { map: "downtown", workers: 1 }, timeoutMs: 30000, note: "the playing checkpoint wrote the Downtown day with its barista" });
    await f.report("Downtown checkpoint");

    // Back to Main Street on the same page: the round trip rebuilds Main Street, not the first build.
    await f.command("run.stage", { mode: "held" });
    await f.see(/the street held/i, { timeoutMs: 30000, note: "the Downtown day is held" });
    await f.click("Main Street");
    await f.see(/clock in at main street/i, { timeoutMs: 10000, note: "the season map points the next day back at Main Street" });
    await f.click("Clock in at Main Street");
    await f.waitFor((p) => p.phase === 1 && p.map === 0 && p.ended === 0, { timeoutMs: 120_000, note: "the game rebuilt on Main Street" });
    await f.expect((p) => p.plots === main.plots, "Main Street's own plots are bound again, not Downtown's");
    await f.expectPage("performance.timeOrigin", "both district switches happened in the same document", pageOrigin);
    await f.command("buildTower1");
    await f.command("tower.build", { point: [0, 0, 4] });
    await f.rpc({ method: "sim_advance", seconds: 5 });
    await f.waitFor((p) => p.towers >= 1, { timeoutMs: 20000, note: "a barista clocks in on Main Street's bend" });
    await f.rpc({ method: "sim_advance", seconds: 2 });
    await f.waitForPage(savedWorker, { value: { map: "main-street", workers: 1 }, timeoutMs: 30000, note: "the playing checkpoint wrote the returned Main Street day with its barista" });
    await f.report("back on Main Street before reload");
    await f.reload();
    await f.see(/continue/i, { timeoutMs: 60000, note: "the reloaded page is back on the title" });
    await f.click("Continue");
    await f.waitFor((p) => p.phase === 1 && p.map === 0 && p.plots === main.plots && p.towers === 1 && p.districts >= 2, { timeoutMs: 120_000, note: "Continue resumes the returned Main Street day, its barista and both district holds" });
    await f.report("Main Street after Continue");
  },
});
