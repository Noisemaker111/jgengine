/** @jsxImportSource @jgengine/core/ui/jsx */
import { useState } from "@jgengine/core/ui/jsx";
import { Button, FULL, Muted, Stack } from "../ui/kit";
import { Action, Card, Choices, PriceForm, ScrollPage, Section, Terms, price, ready, time, type Actions } from "./ExchangeViewParts";
import type { DatasetBoardView, DatasetOrderView, ExchangeAvailability } from "./exchange";

const tabs = [{ id: "sell", label: "Sell data" }, { id: "buy", label: "Buy data" }, { id: "activity", label: "My requests" }] as const;
const sizes = [{ id: "200", label: "200 tokens" }, { id: "500", label: "500 tokens" }] as const;
const statuses: Record<DatasetOrderView["status"], string> = { open: "OPEN", completed: "FILLED", cancelled: "CANCELLED" };

function DatasetSale({ order, board, actions }: { order?: DatasetOrderView; board: DatasetBoardView; actions: Actions }) {
  const tokens = order?.dataTokens ?? board.npcDataTokens;
  const shortfall = tokens - board.dataTokens;
  const available: ExchangeAvailability = order === undefined && !board.npcAvailable
    ? { kind: "blocked", reason: { code: "quota-reached" } }
    : shortfall > 0
      ? { kind: "blocked", reason: { code: "denied", message: `Collect ${shortfall.toLocaleString()} more data ${shortfall === 1 ? "token" : "tokens"} to sell this lot.` } }
      : ready;
  return <Card name={`${tokens} training tokens`} tag={order === undefined ? "NPC REQUEST" : "PLAYER REQUEST"}>
    <Terms>{`${price(order?.priceCents ?? board.npcPriceCents)} payout`}</Terms>
    <Action id={`data-sell-${order?.id ?? "npc"}`} actions={actions} available={available}
      label={order === undefined ? "Sell to NPC" : `Sell ${tokens} tokens`}
      intent={order === undefined ? { kind: "fulfill-data" } : { kind: "fulfill-data", orderId: order.id }} />
  </Card>;
}

function DatasetActivity({ order, actions }: { order: DatasetOrderView; actions: Actions }) {
  const buying = order.side === "buyer";
  const amount = buying
    ? order.status === "completed" ? "Paid" : order.status === "cancelled" ? "Returned" : "Held"
    : "Earned";
  return <Card id={`data-activity-${order.id}`} name={`${order.dataTokens} training tokens`}
    tag={`${statuses[order.status]} · ${buying ? "BUYER" : "SELLER"}${order.npc ? " · NPC" : ""}`}>
    <Terms>{`${amount}: ${price(order.priceCents)}`}</Terms>
    {buying && order.status === "open" ? <>
      {order.expiresAt === undefined ? null : <Muted width={FULL}>{`Cash returns if unfilled by ${time.format(order.expiresAt)}.`}</Muted>}
      {order.canCancel ? <Action id={`data-cancel-${order.id}`} actions={actions} available={ready}
        label="Cancel data request" intent={{ kind: "cancel-data", orderId: order.id }} />
        : <Muted width={FULL}>Cancel this request from the lab that posted it.</Muted>}
    </> : null}
  </Card>;
}

export function DatasetMarket({ board, actions, onOpenGpuJobs }: { board: DatasetBoardView; actions: Actions; onOpenGpuJobs: () => void }) {
  const [tab, setTab] = useState<(typeof tabs)[number]["id"]>("sell");
  const [size, setSize] = useState<(typeof sizes)[number]["id"]>("200");
  const offers = board.offers.filter(({ status, side }) => status === "open" && side === "market");
  const activity = board.activity.filter(({ side }) => side !== "market");
  return <>
    <Stack width={FULL} padding={[0, 16, 4, 16]}><Choices options={tabs} value={tab} select={setTab} idPrefix="data-" /></Stack>
    <ScrollPage key={tab}>
      {tab === "sell" ? <>
        <Section title="Sell training data">
          <Terms>{`Data balance: ${board.dataTokens.toLocaleString()} tokens`}</Terms>
          <Muted width={FULL}>Assign a card to Collect data in GPU Jobs. Books and synthetic data are simulated; no training or serving required.</Muted>
          <Button id="data-open-gpu-jobs" width={FULL} minHeight={44} onPress={onOpenGpuJobs}>Open GPU Jobs</Button>
        </Section>
        <Section title="Requests to fill">
          <DatasetSale board={board} actions={actions} />
          {offers.length === 0 ? <Muted width={FULL}>No player data requests right now.</Muted>
            : offers.map((order) => <DatasetSale key={order.id} order={order} board={board} actions={actions} />)}
        </Section>
      </> : tab === "buy" ? <Section title="Request training data">
        <Terms>{`Earned cash: ${price(board.earnedCashCents)}`}</Terms>
        <Muted width={FULL}>For the starter model, a verifier run uses 200 tokens and a fine-tune uses 500.</Muted>
        <Choices options={sizes} value={size} select={setSize} idPrefix="data-size-" />
        <PriceForm actions={actions} label="Post data request" id="data-post" field="Offer price in dollars" fieldId="data-price"
          maximumCents={board.earnedCashCents} primary clearOnAccepted
          createIntent={(priceCents) => ({ kind: "post-data", dataTokens: size === "200" ? 200 : 500, priceCents })} />
        <Muted width={FULL}>Posting holds earned cash. Tokens arrive when another lab fills the request. Cancel before it fills in My requests.</Muted>
      </Section> : <Section title="Your data activity">
        {activity.length === 0 ? <Muted width={FULL}>Your requests and sales will appear here.</Muted>
          : activity.map((order) => <DatasetActivity key={order.id} order={order} actions={actions} />)}
      </Section>}
    </ScrollPage>
  </>;
}
