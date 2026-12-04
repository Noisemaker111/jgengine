/** @jsxImportSource @jgengine/core/ui/jsx */
import { bind } from "@jgengine/core/ui/rune/primitives";
import { GameButton, Plate } from "@jgengine/core/ui/game/parts.view";
import { useGameContext } from "@jgengine/core/ui/provider.view";

import { keep } from "../keep";
import { gameClockMs, session } from "../session";
import { actionCost, lotCost, nextLot, outageOn, TOWN_ACTIONS, wifiOff } from "../sinks";
import { FLANK_POINT_KEY, HAS_FLANK, SPAWN_POINT_KEY } from "../world/path";
import { icon, usePhone } from "./look";

/**
 * The town hall's buttons for a street with cash to burn: a Power Outage on either road, Free Wi-Fi
 * Off against the routers, and a spare lot bought open. Each shows its price, or the seconds it has
 * left while it runs; prices climb with the wave.
 */
export function TownActions() {
  const ctx = useGameContext(), phone = usePhone();
  const gold = () => keep.of(ctx).num("keep.gold");
  const now = () => gameClockMs(ctx);
  const left = (untilMs: number) => Math.max(0, Math.ceil((untilMs - now()) / 1000));
  const width = phone ? 168 : 196;
  const outage = (route: string, name: string) => <GameButton key={route} size="sm" width={width} icon={icon("plug")} label={`Outage: ${name}`} tooltip={TOWN_ACTIONS.outage.detail}
    detail={bind(() => (outageOn(route, now()) ? `Dark · ${left(session.sinks.outage.get(route) ?? 0)}s` : `$${actionCost("outage")}`))}
    opacity={bind(() => (gold() >= actionCost("outage") || outageOn(route, now()) ? 1 : 0.6))} command={{ name: "town.buy", input: { action: "outage", route } }} />;
  return <Plate title="Town hall" padding={phone ? 6 : 8} gap={6} label="Town hall">
    {outage(SPAWN_POINT_KEY, "main")}
    {HAS_FLANK ? outage(FLANK_POINT_KEY, "side") : null}
    <GameButton size="sm" width={width} icon={icon("wifi")} label="Wi-Fi Off" tooltip={TOWN_ACTIONS.wifi.detail}
      detail={bind(() => (wifiOff(now()) ? `Off · ${left(session.sinks.wifiOffUntilMs)}s` : `$${actionCost("wifi")}`))}
      opacity={bind(() => (gold() >= actionCost("wifi") || wifiOff(now()) ? 1 : 0.6))} command={{ name: "town.buy", input: { action: "wifi" } }} />
    <GameButton size="sm" width={width} icon={icon("arrowUp")} label="New lot" tooltip="Buy a spare lot open: one more plot for a worker, for the rest of the day"
      detail={bind(() => (nextLot() === null ? "Every lot open" : `$${lotCost()}`))}
      opacity={bind(() => (nextLot() !== null && gold() >= lotCost() ? 1 : 0.6))} command={{ name: "town.buy", input: { lot: true } }} />
  </Plate>;
}
