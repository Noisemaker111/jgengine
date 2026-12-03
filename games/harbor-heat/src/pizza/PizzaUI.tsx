/** @jsxImportSource @jgengine/core/ui/jsx */
import { useEffect, useMemo } from "@jgengine/core/ui/jsx";
import { perContext } from "@jgengine/core/runtime/perContext";
import { SceneCaptureBinding } from "@jgengine/core/scene/sceneCapture.draw";
import { useSettings } from "@jgengine/core/settings/settings.view";
import { useWorldProjection } from "@jgengine/core/shell/world/WorldEntityFrames.draw";
import { useGame, useGameStore } from "@jgengine/core/ui/hooks.view";
import { useGameContext } from "@jgengine/core/ui/provider.view";
import { bind } from "@jgengine/core/ui/rune/primitives";
import { useRuneViewport } from "@jgengine/core/ui/rune/elements.view";
import { RuneAction, RuneLabel, RuneRoot, RuneView, RuneWorldAnchor, type RuneActionProps, type RuneProjection } from "@jgengine/core/ui/rune/primitives.view";
import { ROADS, SHORE_X } from "../game/world/districts";
import { BODY, DISPLAY, harborTheme, registerHarborFonts } from "../game/ui/theme";
import { PhoneSettings } from "../game/ui/PhoneSettings";
import { useCrewDoor } from "./CrewDoor";
import { PIZZA_ROOM_SEATS } from "./network/room";
import { StaffBook } from "./StaffBook";
import { bakeWindow, packPrice, recipes, recoveryDeduction, scooterRental, type PizzaOrder } from "./rules";
import { atRail, atStaffBook, canManageStaff, canSwapTicket, crewCount, goalFor, inReach, location, locationName, offeredOrder, receiptFor, rideInReach, RIDE, screenStore, selectedOrder, shopStore, staffView, transport } from "./runtime";

registerHarborFonts();

const INK = "#221d1a";
const PAPER = "#fcdfad";
const CREAM = "#fff2cf";
const TOMATO = "#9e3127";
const TEAL = "#164a42";
const GOLD = "#e6a74f";
const WATER = "#6d9a92";
const COAST = "#dbc18f";
const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const time = (sec: number) => {
  const left = Math.max(0, Math.ceil(sec));
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
};
type Pt = readonly [number, number];

const projection = perContext((): { project: ReturnType<typeof useWorldProjection> | null } => ({ project: null }));
const sameOrder = (a?: PizzaOrder, b?: PizzaOrder) => a?.id === b?.id && a?.stage === b?.stage &&
  a?.deadline === b?.deadline && a?.toppings.length === b?.toppings.length && a?.burned === b?.burned && a?.loadedAt === b?.loadedAt;

export function PizzaOverlay() {
  const ctx = useGameContext();
  const project = useWorldProjection();
  useEffect(() => {
    projection(ctx).project = project;
    return () => { projection(ctx).project = null; };
  }, [ctx, project]);
  return <SceneCaptureBinding />;
}

function Stamp({ command, run, children, ...style }: RuneActionProps) {
  const { commands } = useGame();
  return <RuneAction run={() => {
    if (command !== undefined) void commands.run(command.name, command.input ?? {});
    run?.();
  }} minHeight={40} padding={[7, 10, 7, 10]}
    label={typeof children === "string" ? children : ""} border={{ color: INK, width: 2 }} radius={2}
    fill={GOLD} hover="#ffd589" press="#cf8638" shadow={{ x: 3, y: 3, blur: 0, color: "#131b16c0" }}
    justify="center" items="center" {...style}>
    <RuneLabel family={DISPLAY} size={18} color={INK} tracking={0.6}>{children}</RuneLabel>
  </RuneAction>;
}

function Logo({ width }: { width: number }) {
  const size = Math.min(76, width * 0.17);
  return <RuneView items="center" gap={3}>
    <RuneLabel value="MADE FRESH  /  MAINSAIL" family={BODY} size={13} color={PAPER} weight={800} tracking={2.1} />
    <RuneLabel value="HARBOR HEAT" family={DISPLAY} size={size} color={CREAM} tracking={0.8} />
    <RuneView layout="row" items="center" gap={10}>
      <RuneView width={25} height={2} fill={GOLD} />
      <RuneLabel value="VELL’S PIZZA DELIVERY" family={BODY} size={15} color={PAPER} weight={800} tracking={2.5} />
      <RuneView width={25} height={2} fill={GOLD} />
    </RuneView>
  </RuneView>;
}

function Menu() {
  const ui = useGameStore(screenStore.read);
  const settings = useSettings();
  const crew = useCrewDoor();
  const { width } = useRuneViewport();
  const title = ui.screen === "title";
  const pause = ui.screen === "pause";
  const primary = ui.canContinue ? "Continue shift" : "Open the shop";
  return <RuneView anchor="fill" modal fill={pause ? "#14251d80" : "#1628208c"}>
    <RuneView anchor="center" width={Math.min(510, width - 28)} items="center" gap={24}>
      <Logo width={width - 36} />
      <RuneView items="center" width={Math.min(267, width - 50)} gap={10}>
        {title ? <>
          <Stamp command={{ name: ui.canContinue ? "pizza.continue" : "game.start" }} width={{ fraction: 1 }} disabled={!ui.loaded}>{primary}</Stamp>
          {ui.canContinue ? <Stamp command={{ name: "game.start" }} fill={PAPER} width={{ fraction: 1 }}>New shop</Stamp> : null}
          {crew !== null ? <Stamp run={crew.enter} width={{ fraction: 1 }} fill={PAPER}>Join a crew</Stamp> : null}
          <Stamp run={settings.open} fill={PAPER} width={{ fraction: 1 }}>Settings</Stamp>
          <Stamp command={{ name: "pizza.credits" }} fill={PAPER} width={{ fraction: 1 }}>Credits</Stamp>
        </> : pause ? <>
          <RuneLabel value="BACK IN FIVE" family={DISPLAY} color={CREAM} size={36} />
          <Stamp command={{ name: "pizza.pause" }} width={{ fraction: 1 }}>Back to the shift</Stamp>
          <Stamp run={settings.open} fill={PAPER} width={{ fraction: 1 }}>Settings</Stamp>
          {crew?.joined === true ? <Stamp run={crew.leave} width={{ fraction: 1 }} fill={PAPER}>Leave crew</Stamp>
            : <Stamp command={{ name: "pizza.title" }} width={{ fraction: 1 }} fill={PAPER}>Close for now</Stamp>}
        </> : <>
          <RuneLabel value="JGENGINE • HARBOR HEAT TEAM" family={DISPLAY} color={CREAM} size={22} />
          <RuneLabel value="Original shop and fleet art. Licensed city assets by Microsoft Rocketbox, Quaternius, ambientCG and Poly Haven. See the art credits." family={BODY} color={CREAM} size={15} />
          <Stamp command={{ name: "pizza.title" }}>Back to the sign</Stamp>
        </>}
      </RuneView>
    </RuneView>
  </RuneView>;
}

function PrepMark({ order }: { order: PizzaOrder }) {
  if (order.stage !== "sauce" && order.stage !== "toppings") return null;
  const stamps: Readonly<Record<string, string>> = { cheese: "#ffeac5", basil: "#5b7f43", mushroom: "#85573d", pepperoni: "#63262f" };
  return <RuneView width={43} height={43} radius={22} fill="#cc934c" border={{ color: "#a5693d", width: 2 }}>
    <RuneView pin={[3, 3, null, null]} width={33} height={33} radius={17} fill={order.stage === "sauce" ? PAPER : TOMATO} />
    {order.toppings.map((name, i) => <RuneView key={name} pin={[5 + 12 * i, 9 + 5 * i, null, null]} width={12} height={11} radius={6} fill={stamps[name]!} />)}
  </RuneView>;
}

function Ticket({ compact }: { compact: boolean }) {
  const ctx = useGameContext();
  const order = useGameStore(selectedOrder, sameOrder);
  const alternate = useGameStore(canSwapTicket);
  const goal = goalFor(ctx, order);
  if (order === undefined || goal === null) return null;
  const recipe = recipes[order.recipeId];
  const active = order.stage !== "offered";
  const remain = () => (order.deadline ?? shopStore.read(ctx).now) - shopStore.read(ctx).now;
  const width = compact ? 205 : 278;
  return <RuneView width={width} gap={0} label="Order ticket rail">
    <RuneView layout="row" height={21} fill={TEAL} padding={[2, 9, 2, 9]} justify="between" items="center"
      border={{ color: "#0b2e27", width: 1 }} shadow={{ x: 3, y: 3, blur: 0, color: "#10160cab" }}>
      <RuneLabel value="VELL’S   /   TICKET RAIL" family={BODY} weight={800} size={11} color={CREAM} tracking={1} />
      <RuneLabel value={`#${order.id.slice(order.id.lastIndexOf("-") + 1).padStart(2, "0")}`} mono color={PAPER} size={11} />
    </RuneView>
    <RuneView width={width - 9} padding={[8, 11, 9, 11]} gap={5} fill={CREAM}
      shadow={{ x: 4, y: 4, blur: 0, color: "#22150fab" }}>
      <RuneView layout="row" items="center" justify="between" gap={5}>
        <RuneLabel value={recipe.label} family={DISPLAY} size={compact ? 21 : 25} color={TOMATO} />
        <RuneLabel value={active ? bind(remain) : recipe.base} format={active ? time : money} mono size={13}
          color={active ? bind(() => remain() < 25 ? TOMATO : INK) : INK} />
      </RuneView>
      <RuneLabel value={locationName(order.destinationId).toUpperCase()} family={BODY} weight={800} size={11} color={INK} tracking={0.7} />
      {!active ? <RuneLabel value={`${time(order.seconds)}  /  ${recipe.toppings.join(" + ")}`} family={BODY} weight={700} size={12} color={TOMATO} /> : null}
      <RuneView height={1} fill="#bf9b73" />
      <RuneView layout="row" items="center" justify="between">
        <RuneLabel value={order.stage === "offered" ? `${goal.label} at the rail` : goal.label} family={BODY} size={16} weight={800} color={TEAL} />
        <PrepMark order={order} />
      </RuneView>
      <RuneLabel value={bind(() => {
        const current = goalFor(ctx);
        if (current === null) return "";
        if (current.id === order.destinationId) return `${Math.ceil(current.distance)} m  •  ${order.stage === "carried" ? "KEEP IT HOT" : "DELIVERY"}`;
        return `${locationName(current.id)}  /  ${Math.ceil(current.distance)} m`;
      })} family={BODY} size={11} weight={700} color={INK} />
      {alternate ? <Stamp command={{ name: "pizza.focus" }} minHeight={34} fill={PAPER}>Swap ticket</Stamp> : null}
    </RuneView>
  </RuneView>;
}

function Oven({ compact }: { compact: boolean }) {
  const ctx = useGameContext();
  const order = useGameStore(selectedOrder, sameOrder);
  if (order?.stage !== "oven" || order.loadedAt === null) return null;
  const elapsed = () => shopStore.read(ctx).now - (order.loadedAt ?? 0);
  const width = compact ? 201 : 235;
  const runway = width - 28;
  return <RuneView width={width} gap={7} padding={[9, 13, 10, 13]} border={{ color: "#a38b5d", width: 2 }} fill="#29241b"
    shadow={{ x: 3, y: 3, blur: 0, color: "#110f0cc0" }} label="Deck oven timer">
    <RuneView layout="row" justify="between">
      <RuneLabel value="DECK OVEN  /  01" family={DISPLAY} size={17} color={PAPER} />
      <RuneLabel value={bind(elapsed)} format={(n) => `${Math.min(bakeWindow.burn, Math.floor(n))} s`} mono size={13} color={GOLD} />
    </RuneView>
    <RuneView width={runway} height={15} fill="#aa9270" border={{ color: "#170f0b", width: 1 }}>
      <RuneView pin={[0, 0, null, null]} x={Math.floor(runway * bakeWindow.ready / bakeWindow.burn)}
        width={runway * (bakeWindow.idealEnd - bakeWindow.ready) / bakeWindow.burn} height={13} fill="#61a17a" />
      <RuneView pin={[0, 0, null, null]} x={Math.floor(runway * bakeWindow.idealEnd / bakeWindow.burn)}
        width={runway * (bakeWindow.burn - bakeWindow.idealEnd) / bakeWindow.burn - 2} height={13} fill="#a8432c" />
      <RuneView pin={[0, 0, null, null]} x={bind(() => Math.min(runway - 4, runway * elapsed() / bakeWindow.burn))}
        width={3} height={14} fill={CREAM} />
    </RuneView>
    <RuneLabel value={bind(() => order.burned ? "BURNT — REMAKE IT" : elapsed() < bakeWindow.ready ? "PALE — LET IT BAKE"
      : elapsed() <= bakeWindow.idealEnd ? "GOLDEN — PULL NOW" : "DARKENING — PULL QUICKLY")}
      family={BODY} weight={800} tracking={0.65} size={12} color={order.burned ? "#ff937a" : CREAM} />
  </RuneView>;
}

const chartCenter = (): Pt => {
  const shop = location("pizza-counter");
  return shop === null ? [-198, 44] : [shop[0] + 14, shop[2] + 4];
};

function Chart({ compact }: { compact: boolean }) {
  const ctx = useGameContext();
  const size = compact ? 114 : 164;
  const center = chartCenter();
  const scale = size / 132;
  const point = ([x, z]: Pt): Pt => [(x - center[0]) * scale + size / 2, (z - center[1]) * scale + size / 2];
  const mark = (p: Pt): Pt => {
    const [x, y] = point(p);
    const clamp = (v: number) => Math.max(4, Math.min(size - 7, v));
    return [clamp(x), clamp(y)];
  };
  const road = (a: Pt, b: Pt) => {
    const [x, y] = point(a);
    const [ex, ey] = point(b);
    const d = Math.hypot(ex - x, ey - y) || 1;
    const px = (ey - y) * 2.2 / d, py = (x - ex) * 2.2 / d;
    return { points: [[x - px, y - py], [ex - px, ey - py], [ex + px, ey + py], [x + px, y + py]] as Pt[], viewBox: [size, size] as Pt };
  };
  const roads = ROADS.filter(({ from, to }) =>
    Math.min(from[0], to[0]) - center[0] < 70 && Math.max(from[0], to[0]) - center[0] > -70 &&
    Math.min(from[1], to[1]) - center[1] < 70 && Math.max(from[1], to[1]) - center[1] > -70);
  const shore = Math.max(0, Math.min(size, point([SHORE_X, 0])[0]));
  const counter = location("pizza-counter");
  const shop = counter === null ? point(center) : mark([counter[0], counter[2]]);
  const where = (which: "player" | "order") => {
    const body = ctx.scene.entity.get(ctx.player.possession.active(ctx.player.userId));
    const goal = goalFor(ctx);
    const at = which === "player" ? body?.position : goal?.at;
    return at === undefined ? [0, 0] : mark([at[0], at[2]]);
  };
  return <RuneView padding={5} gap={3} width={size + 12} fill={PAPER} border={{ color: "#5a4430", width: 1 }}
    shadow={{ x: 3, y: 4, blur: 0, color: "#1b150da6" }} label="Mainsail route chart">
    <RuneView layout="row" justify="between" items="center">
      <RuneLabel value="MAINSAIL" family={DISPLAY} size={compact ? 13 : 17} color={TOMATO} />
      <RuneLabel value="N ↑" mono size={10} color={INK} />
    </RuneView>
    <RuneView width={size} height={size} clip fill={COAST} border={{ width: 1, color: "#9b7955" }}>
      <RuneView pin={[0, 0, null, 0]} width={shore} fill={WATER} />
      {roads.map((seg, i) => <RuneView key={i} pin={[0, 0, null, null]} width={size} height={size} fill="#f6e8bf"
        shape={road(seg.from, seg.to)} />)}
      <RuneView pin={[0, 0, null, null]} x={shop[0] - 3} y={shop[1] - 3} width={6} height={6} fill={TEAL} />
      <RuneView pin={[0, 0, null, null]} x={bind(() => where("order")[0] - 4)} y={bind(() => where("order")[1] - 4)}
        width={8} height={8} radius={4} fill={TOMATO} border={{ color: CREAM, width: 1 }} />
      <RuneView pin={[0, 0, null, null]} x={bind(() => where("player")[0] - 4)} y={bind(() => where("player")[1] - 4)}
        width={8} height={8} radius={4} fill={TEAL} border={{ color: CREAM, width: 1 }} />
    </RuneView>
  </RuneView>;
}

function Slip() {
  const receipt = useGameStore(receiptFor);
  const { width } = useRuneViewport();
  if (receipt === null) return null;
  const amount = (label: string, value: string) => <RuneView layout="row" items="center" justify="between" gap={8}>
    <RuneLabel value={label} family={BODY} weight={700} size={15} color={INK} />
    <RuneLabel value={value} mono size={14} color={INK} />
  </RuneView>;
  return <RuneView anchor="center" width={Math.min(300, width - 30)} gap={8} padding={[15, 17, 17, 17]} fill={CREAM}
    shadow={{ x: 6, y: 7, blur: 0, color: "#20150cc0" }} label="Delivery receipt">
    <RuneLabel value="VELL’S  /  MAINSAIL" tracking={1.2} family={BODY} weight={800} size={12} color={INK} />
    <RuneLabel value={receipt.total > 0 ? "DELIVERED" : "MISSED ORDER"} family={DISPLAY} size={35} color={receipt.total > 0 ? TEAL : TOMATO} />
    <RuneLabel value={receipt.label} family={BODY} weight={800} size={17} color={INK} />
    <RuneView height={1} fill="#9b7955" />
    {amount("Pizza", money(receipt.base))}
    {amount("Tip", money(receipt.tip))}
    {receipt.deduction > 0 ? amount("Vendor advance", `-${money(receipt.deduction)}`) : null}
    {amount("Cash in", money(receipt.total))}
    <RuneView height={1} fill="#9b7955" />
    {amount("Bake / heat / recipe", `${receipt.bake}/${receipt.heat}/${receipt.match}`)}
    {amount("Time left", time(receipt.remaining))}
    <RuneLabel value={receipt.reason} family={BODY} color={INK} size={15} />
    <Stamp command={{ name: "pizza.receipt.fold", input: { orderId: receipt.orderId } }}>Fold receipt</Stamp>
  </RuneView>;
}

function Street() {
  const ctx = useGameContext();
  const door = useCrewDoor();
  const { width, height } = useRuneViewport();
  const ui = useGameStore(screenStore.read);
  const compact = width < 600;
  const crew = useGameStore(crewCount);
  const claims = useGameStore((c) => shopStore.read(c).orders
    .filter((order) => order.stage === "carried" && order.carrierId !== null && order.carrierId !== c.player.userId)
    .map((order) => `#${order.id.slice(order.id.lastIndexOf("-") + 1)} · ${order.carrierId!.replace(/^seat([1-4])$/, "Seat $1")}`)
    .join("   "));
  const current = useGameStore((c) => {
    const goal = goalFor(c);
    const shop = shopStore.read(c);
    return {
      goal: goal?.id, cursor: goal === null || !inReach(goal) ? "" : goal.ready ? goal.label : "Watch the oven",
      orderId: goal?.action.orderId,
      atCounter: atRail(c), offered: offeredOrder(c), many: shop.orders.filter((o) => o.stage === "offered").length > 1,
      staffBook: shop.delivered > 0 && atStaffBook(c),
      needAdvance: shop.cash < packPrice,
      bike: rideInReach(c, "pizza-bike"), scooter: rideInReach(c, "pizza-scooter"),
      ride: transport(c),
    };
  }, (a, b) => a.goal === b.goal && a.orderId === b.orderId && a.cursor === b.cursor && a.atCounter === b.atCounter && a.offered?.id === b.offered?.id &&
    a.many === b.many && a.staffBook === b.staffBook && a.needAdvance === b.needAdvance && a.bike === b.bike && a.scooter === b.scooter && a.ride === b.ride);
  const target = current.goal === undefined ? null : location(current.goal);
  const ground: readonly [number, number, number] | undefined = target === null ? undefined
    : [target[0], ctx.world.groundHeightAt(target[0], target[2]) + target[1] + 2.1, target[2]];
  const showNav = current.goal?.startsWith("pizza-drop") === true;
  const secondSlip = current.atCounter && current.cursor !== "Take order" ? current.offered : undefined;
  return <>
    <RuneView anchor="top-left" inset={compact ? 8 : 18} gap={7}>
      <Ticket compact={compact} />
      <Oven compact={compact} />
      {crew > 1 && claims.length > 0 ? <RuneView padding={[5, 8, 5, 8]} gap={2} fill={CREAM} border={{ color: TEAL, width: 1 }}>
        <RuneLabel value="OUT WITH THE CREW" family={DISPLAY} size={15} color={TEAL} />
        <RuneLabel value={claims} family={BODY} size={12} color={INK} />
      </RuneView> : null}
    </RuneView>
    <RuneView anchor="top-right" inset={compact ? 8 : 18} gap={5} items="end">
      <RuneView padding={[5, 8, 5, 8]} fill={TEAL} shadow={{ x: 2, y: 2, blur: 0, color: "#17281caa" }}>
        <RuneLabel value={bind(() => money(shopStore.read(ctx).cash))} family={DISPLAY} size={20} color={CREAM} />
        <RuneLabel value={bind(() => `${shopStore.read(ctx).rating.toFixed(1)} / 5  •  ${shopStore.read(ctx).stock.dough} DOUGH`)}
          family={BODY} size={compact ? 10 : 12} weight={800} color={PAPER} />
        {crew > 0 ? <RuneLabel value={`CREW ${crew}/${PIZZA_ROOM_SEATS}`} family={BODY} size={compact ? 10 : 12} weight={800} color={PAPER} /> : null}
      </RuneView>
      <Stamp command={{ name: "pizza.pause" }} fill={PAPER}>Pause</Stamp>
      {door?.joined === true ? <Stamp run={door.leave} minHeight={36} fill={PAPER}>Leave crew</Stamp> : null}
      {showNav && compact ? <Chart compact /> : null}
    </RuneView>
    {showNav && !compact ? <RuneView anchor="bottom-left" inset={18}><Chart compact={false} /></RuneView> : null}
    {ground === undefined || ui.receipt ? null : <RuneWorldAnchor position={ground}>
      <RuneView x={-65} y={-26} width={130} height={28} items="center" justify="center" padding={[2, 6, 2, 6]}
        fill={TEAL} border={{ color: PAPER, width: 2 }} radius={2}
        opacity={bind(() => (goalFor(ctx)?.distance ?? 999) <= 48 ? 1 : 0)}>
        <RuneLabel value={locationName(current.goal ?? "")} family={DISPLAY} size={15} color={CREAM} />
      </RuneView>
    </RuneWorldAnchor>}
    {!ui.receipt ? <RuneView anchor="bottom" inset={compact ? (height > width ? 130 : 76) : 24}
      width={Math.min(width - 24, compact ? 330 : 525)} items="center" gap={6}>
      {ui.message.length > 0 ? <RuneView padding={[4, 8, 5, 8]} fill={INK}>
        <RuneLabel value={ui.message} color={CREAM} family={BODY} size={14} />
      </RuneView> : null}
      {current.cursor.length > 0 ? <Stamp command={{ name: "pizza.use", input: { orderId: current.orderId, step: current.cursor } }}
        disabled={current.cursor === "Watch the oven"}>{current.cursor}</Stamp> : null}
      {secondSlip === undefined ? null : <RuneView width={Math.min(width - 26, 262)} gap={4} padding={[6, 9, 6, 9]} fill={CREAM} border={{ width: 1, color: INK }}>
        <RuneLabel value={locationName(secondSlip.destinationId)} family={DISPLAY} size={17} color={TOMATO} />
        <RuneLabel value={`${money(recipes[secondSlip.recipeId].base)}  /  ${time(secondSlip.seconds)}  /  ${recipes[secondSlip.recipeId].toppings.join(" + ")}`}
          family={BODY} size={12} weight={800} color={INK} />
        <Stamp command={{ name: "pizza.accept", input: { orderId: secondSlip.id } }} fill={PAPER}>{`Take ${recipes[secondSlip.recipeId].label}`}</Stamp>
      </RuneView>}
      {current.atCounter || current.staffBook ? <RuneView layout="row" gap={6}>
        {current.atCounter && current.many ? <Stamp command={{ name: "pizza.ticket" }} fill={PAPER}>Next slip</Stamp> : null}
        {current.atCounter ? <Stamp command={{ name: "pizza.stock" }} fill={PAPER}>{current.needAdvance ? "Vendor advance" : `Stock ${money(packPrice)}`}</Stamp> : null}
        {current.staffBook ? <Stamp command={{ name: "pizza.staff.open" }} fill={PAPER}>Staff rota</Stamp> : null}
      </RuneView> : null}
      {current.atCounter && current.needAdvance ? <RuneLabel value={`Borrowed stock costs ${money(recoveryDeduction)} from the sale`} family={BODY}
        size={12} color={CREAM} weight={800} fill={INK} padding={[3, 6, 3, 6]} /> : null}
      <RuneView layout="row" gap={6}>
        {current.ride !== "foot" ? <Stamp command={{ name: "pizza.dismount" }} fill={PAPER}>Park</Stamp> : <>
          {current.bike ? <Stamp command={{ name: "pizza.bike" }} fill={PAPER}>{RIDE["pizza-bike"].label}</Stamp> : null}
          {current.scooter ? <Stamp command={{ name: "pizza.scooter" }} fill={PAPER}>{`Scooter ${money(scooterRental)}`}</Stamp> : null}
        </>}
      </RuneView>
    </RuneView> : <Slip />}
  </>;
}

function CrewTimecards() {
  const ctx = useGameContext();
  const { commands } = useGame();
  const door = useCrewDoor();
  const staff = useGameStore(staffView);
  const message = useGameStore((c) => screenStore.read(c).message);
  const close = () => { void commands.run("pizza.staff.close", {}); };
  return <RuneView anchor="fill" items="center" justify="center" modal onBack={close} gap={6} fill="#172d27a0">
    <StaffBook staff={staff} canManage={canManageStaff(ctx)} message={message || null} close={close}
      hire={(candidateId, blocks) => { void commands.run("pizza.staff.change", { kind: "hire", candidateId, blocks }); }}
      schedule={(candidateId, blocks) => { void commands.run("pizza.staff.change", { kind: "schedule", candidateId, blocks }); }} />
    {door?.joined ? <Stamp run={door.leave} fill={PAPER}>Leave crew</Stamp> : null}
  </RuneView>;
}

export function PizzaUI() {
  const ctx = useGameContext();
  const screen = useGameStore((c) => screenStore.read(c).screen);
  const settings = useSettings();
  const { width, height } = useRuneViewport();
  const project = useMemo<RuneProjection>(() => ({ position }) => {
    const point = position === undefined ? null : projection(ctx).project?.(position) ?? null;
    return point === null ? { x: 0, y: 0, visible: false } : { x: point.x, y: point.y, visible: !point.behind };
  }, [ctx]);
  return <RuneRoot context={ctx} theme={harborTheme} project={project}>
    {settings.isOpen ? <RuneView anchor="fill" modal onBack={settings.close} fill="#162820a8">
      <RuneView anchor="center" width={Math.min(450, width - 28)} padding={14} gap={8} fill={GOLD} border={{ width: 3, color: TEAL }}>
        <RuneLabel value="SHOP RADIO • SETTINGS" family={DISPLAY} size={25} color={INK} />
        <PhoneSettings maxHeight={Math.max(100, height - 180)} />
        <Stamp run={settings.close} fill={PAPER}>Close settings</Stamp>
      </RuneView>
    </RuneView> : screen === "play" ? <Street /> : screen === "staff" ? <CrewTimecards /> : <Menu />}
  </RuneRoot>;
}
