/** @jsxImportSource @jgengine/core/ui/jsx */
import { useState } from "@jgengine/core/ui/jsx";
import type { Id } from "@llmville/backend/convex/_generated/dataModel";
import { FULL, Label, Muted, Stack, Text } from "../ui/kit";
import { Action, Card, Choice, Choices, PriceForm, ScrollPage, Section, Terms, exactTime, price, ready, type Actions } from "./ExchangeViewParts";
import type { EvalBoardView, EvalOrderView } from "./exchange";

const tabs = [{ id: "work", label: "Find work" }, { id: "buy", label: "Buy an eval" }, { id: "orders", label: "My orders" }] as const;
const statuses: Record<EvalOrderView["status"], string> = { open: "OPEN", running: "RUNNING", completed: "COMPLETED", cancelled: "CANCELLED" };

function EvalOffer({ order, actions }: { order: EvalOrderView; actions: Actions }) {
  return <Card name={order.modelName} tag="PLAYER ORDER">
    <Terms>{`${price(order.priceCents)} payout on delivery`}</Terms>
    <Action id={`evals-take-${order.id}`} actions={actions} available={ready} label={`Take eval for ${order.modelName}`}
      intent={{ kind: "take-eval", orderId: order.id }} />
  </Card>;
}

function EvalActivity({ order, actions }: { order: EvalOrderView; actions: Actions }) {
  const buying = order.side === "buyer";
  return <Card name={order.modelName} tag={`${statuses[order.status]} · ${buying ? "BUYER" : "EVALUATOR"}${order.npc ? " · NPC" : ""}`}>
    <Terms>{`${buying ? order.status === "completed" ? "Paid" : order.status === "cancelled" ? "Returned" : "Held"
      : order.status === "completed" ? "Earned" : "Payout"}: ${price(order.priceCents)}`}</Terms>
    {order.status === "open" && order.expiresAt !== undefined ? <Muted width={FULL}>{`Returns if unclaimed by ${exactTime.format(order.expiresAt)}`}</Muted> : null}
    {order.status === "running" && order.dueAt !== undefined ? <Muted width={FULL}>{`Due ${exactTime.format(order.dueAt)}`}</Muted> : null}
    {order.report === undefined ? null : <Stack width={FULL} gap={3}>
      <Label>PRIVATE EVAL REPORT</Label>
      <Text size={15} weight={800} width={FULL}>{`Blind routing accuracy: ${order.report.accuracyPct.toLocaleString()}%`}</Text>
      <Muted width={FULL}>{`${order.report.correct} of ${order.report.total} unseen routes correct.`}</Muted>
    </Stack>}
    {buying && order.status === "open" ? <Action id={`evals-cancel-${order.id}`} actions={actions} available={ready} label={`Cancel eval for ${order.modelName}`}
      intent={{ kind: "cancel-eval", orderId: order.id }} /> : null}
  </Card>;
}

export function EvalMarket({ board, actions }: { board: EvalBoardView; actions: Actions }) {
  const [tab, setTab] = useState<(typeof tabs)[number]["id"]>("work");
  const [modelId, setModelId] = useState<Id<"models">>();
  const selected = board.models.find(({ id }) => id === modelId);
  const available = board.offers.filter(({ status, side }) => status === "open" && side === "market");
  return <>
    <Stack width={FULL} padding={[0, 16, 4, 16]}><Choices options={tabs} value={tab} select={setTab} idPrefix="evals-" /></Stack>
    <ScrollPage key={tab}>
      {tab === "work" ? <>
        <Section title="Earn by evaluating">
          <Muted width={FULL}>Run a blind routing test for another lab or the NPC desk. You don’t need to train or serve a model to take eval work.</Muted>
          <Card name="NPC routing eval" tag="NPC ORDER">
            <Terms>{`${price(board.npcPriceCents)} payout on delivery`}</Terms>
            <Action id="evals-take-npc" actions={actions} available={board.npcAvailable ? ready : { kind: "blocked", reason: { code: "quota-reached" } }}
              label="Take NPC eval" intent={{ kind: "take-eval" }} />
          </Card>
        </Section>
        <Section title="Public eval board">
          {available.length === 0 ? <Muted width={FULL}>No player orders available right now.</Muted>
            : available.map((order) => <EvalOffer key={order.id} order={order} actions={actions} />)}
        </Section>
      </> : tab === "buy" ? <Section title="Order an independent eval">
        <Muted width={FULL}>Find out how often one of your models routes correctly on unseen tasks. An independent evaluator takes the order, and the report stays off the public board.</Muted>
        <Terms>{`Earned cash: ${price(board.earnedCashCents)}`}</Terms>
        {board.models.length === 0 ? <Muted width={FULL}>Train and reveal a model before posting an eval order.</Muted> : <>
          <Label>CHOOSE A MODEL</Label>
          {board.models.map(({ id, name }) => <Choice key={id} id={`evals-model-${id}`} label={name} selected={selected?.id === id} width={FULL} select={() => setModelId(id)} />)}
          {selected === undefined ? <Muted width={FULL}>Choose a model to set its eval price.</Muted> : <Card name={selected.name}>
            <Muted width={FULL}>Posting holds your payment. Cancel an open order in My orders to get the money back. Once taken, the order runs to delivery.</Muted>
            <PriceForm key={selected.id} actions={actions} label="Post eval order" id="evals-post" field="Eval price in dollars" fieldId="evals-price"
              maximumCents={board.earnedCashCents} primary clearOnAccepted createIntent={(priceCents) => ({ kind: "post-eval", modelId: selected.id, priceCents })} />
          </Card>}
        </>}
      </Section> : <Section title="Your eval activity">
        {board.activity.length === 0 ? <Muted width={FULL}>Your orders, payouts and private reports will appear here.</Muted>
          : board.activity.map((order) => <EvalActivity key={order.id} order={order} actions={actions} />)}
      </Section>}
    </ScrollPage>
  </>;
}
