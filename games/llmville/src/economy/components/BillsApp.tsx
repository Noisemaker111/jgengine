/** @jsxImportSource @jgengine/core/ui/jsx */
import { useState } from "@jgengine/core/ui/jsx";
import { RuneView } from "@jgengine/core/ui/rune/primitives.view";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";

import { api } from "@llmville/backend/convex/_generated/api";
import type { Id } from "@llmville/backend/convex/_generated/dataModel";
import { MAX_LATE_FEE_DAYS, GRACE_PERIOD_DAYS } from "@llmville/game/economy/billing";
import { CELL_RENT_PER_GAME_DAY } from "@llmville/game/datacenter/claims";
import { COOLANT_RATE_PER_KW, ELECTRICITY_RATE_PER_KW } from "@llmville/game/economy/billingRates";
import { InvoiceBillCard } from "./InvoiceBillCard";
import { C, FULL, Label, Muted, Panel, Stack, Text, useCompact } from "../../ui/kit";

interface BillsAppProps {
  gameId: Id<"games">;
  playerId: string;
  money: number;
  canEditGame: boolean;
}

type BillOverview = NonNullable<FunctionReturnType<typeof api.bills.overview>>;
type BillRow = BillOverview["unpaid"][number];

const moneyLabel = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD", minimumFractionDigits: 0, maximumFractionDigits: 2 });
const timeLabel = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const MANUAL_PAYMENT_TOLERANCE_CENTS = 50;

function paymentLimit(bill: BillRow, overview: BillOverview, money: number): number {
  const feesStopAt = bill.dueAt + MAX_LATE_FEE_DAYS * overview.forecast.periodMs;
  if (!bill.isOverdue || overview.now >= feesStopAt || bill.aprRate <= 0) return bill.totalDue;
  const limit = (Math.round(bill.totalDue * 100) + MANUAL_PAYMENT_TOLERANCE_CENTS) / 100;
  return Math.max(bill.totalDue, Math.min(money, limit));
}

export function BillsApp({ gameId, playerId, money, canEditGame }: BillsAppProps) {
  const overview = useQuery(api.bills.overview, canEditGame ? { gameId } : "skip");
  const payBill = useMutation(api.bills.pay);
  const [paying, setPaying] = useState<BillRow["id"] | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  if (!canEditGame) return <Muted size={13}>Only the lab operator can view its forecast and payment history.</Muted>;
  if (overview === undefined) return <Muted size={13}>Loading invoices…</Muted>;
  if (overview === null) return <Muted size={13}>This lab’s invoices aren’t available.</Muted>;

  const pay = async (bill: BillRow, maxTotalDue: number) => {
    if (paying !== null) return;
    setPaying(bill.id);
    setFeedback(null);
    try {
      const result = await payBill({ gameId, billId: bill.id, externalId: playerId, maxTotalDue });
      setFeedback(result.paid ? "Payment recorded." : result.reason === "insufficient_funds" ? "Not enough cash for this invoice." : result.reason);
    } catch {
      setFeedback("Could not pay the invoice. Check your connection and try again.");
    } finally {
      setPaying(null);
    }
  };
  return <BillsList overview={overview} money={money} canEditGame={canEditGame} paying={paying} feedback={feedback} onPay={pay} />;
}

export function BillsList({ overview, money, canEditGame, paying = null, feedback = null, onPay }: {
  overview: BillOverview; money: number; canEditGame: boolean; paying?: BillRow["id"] | null; feedback?: string | null; onPay: (bill: BillRow, maxTotalDue: number) => unknown;
}) {
  const compact = useCompact();
  const { unpaid, hasMoreOpenBills, outstandingCount, outstandingTotal, overdueCount, recentPayments, forecast } = overview;
  const nextTotal = forecast.bills.reduce((sum, bill) => sum + bill.amount, 0);
  const shortfall = Math.round((outstandingTotal + nextTotal - money) * 100) / 100;
  const hours = forecast.periodMs / 3_600_000;
  const interval = hours >= 1 ? `${Number(hours.toFixed(2))} real ${hours === 1 ? "hour" : "hours"}` : `${Number((hours * 60).toFixed(2))} real minutes`;
  const upcoming = forecast.startsAt <= overview.now ? "at the next billing check" : `from ${timeLabel.format(forecast.startsAt)}`;

  return <Stack gap={14} width={FULL}>
    {overdueCount > 0 || shortfall > 0 ? <Panel shell="inset" gap={6} padding={12} width={FULL}>
      <Text size={14} weight={800} color={C.amber}>{overdueCount > 0 ? "Bills past due" : "Cash may run short"}</Text>
      {shortfall > 0 ? <Muted size={12}>{`You’re ${hasMoreOpenBills ? "at least " : ""}${moneyLabel.format(shortfall)} short of covering open bills and the next estimate at your current balance.`}</Muted> : null}
      <Muted size={12}>Unpaid bills won’t sell gear or reset your lab. You can keep serving to earn cash, or pull unused GPUs and remove liquid coolers at your rack to cut the next utility bill. Sell one spare item at a time from Storage if you need cash now.</Muted>
    </Panel> : null}
    <Panel shell="inset" gap={7} padding={12} width={FULL}>
      <Label>ESTIMATED NEXT BILL</Label>
      <Text size={16} weight={800}>{`Game day ${forecast.gameDay} · ${moneyLabel.format(nextTotal)}`}</Text>
      <Muted size={12}>{`Online billing ${upcoming}. One game day is ${interval}. Returning after a gap bills the current period only, not every missed day.`}</Muted>
      {forecast.bills.map((bill) => <Text key={bill.billType} size={12}>{`${bill.description} → ${moneyLabel.format(bill.amount)}`}</Text>)}
      <Muted size={12}>{`These are snapshots, not metered energy. When training is queued or a model is deployed, electricity counts all installed GPUs and cooling (base ${moneyLabel.format(ELECTRICITY_RATE_PER_KW)}/kW, adjusted by the market when billing is expected). Liquid cooling costs ${moneyLabel.format(COOLANT_RATE_PER_KW)}/unit and land costs ${moneyLabel.format(CELL_RENT_PER_GAME_DAY)}/cell even when idle.`}</Muted>
    </Panel>
    <Label>{hasMoreOpenBills
      ? `${outstandingCount}+ OPEN INVOICES · ${moneyLabel.format(outstandingTotal)} SHOWN · ${overdueCount} SHOWN OVERDUE`
      : `OPEN INVOICES · ${moneyLabel.format(outstandingTotal)} · ${overdueCount} OVERDUE`}</Label>
    <Muted size={12}>{`Bills auto-pay when affordable. After ${GRACE_PERIOD_DAYS} game days, late fees accrue on the original amount for at most ${MAX_LATE_FEE_DAYS} more game days.`}</Muted>
    {unpaid.some((bill) => paymentLimit(bill, overview, money) > bill.totalDue)
      ? <Muted size={12}>For a bill whose late fee is still accruing, Pay up to allows a small increase before the payment clears. You pay only what is owed.</Muted>
      : null}
    {feedback === null ? null : <Text size={12}>{feedback}</Text>}
    {unpaid.length === 0 ? <Muted size={13}>No outstanding bills. The lab is paid up.</Muted> : null}
    {hasMoreOpenBills ? <Muted size={12}>{`Showing the oldest ${unpaid.length} unpaid invoices. Automatic collection checks newer bills too.`}</Muted> : null}
    <RuneView layout="grid" columns={compact ? 1 : 2} gap={12} width={FULL}>
      {unpaid.map((bill) => {
        const maxPaymentUsd = paymentLimit(bill, overview, money);
        return <InvoiceBillCard key={bill.id} label={bill.description} amountUsd={bill.totalDue} billType={bill.type} isOverdue={bill.isOverdue}
          canAfford={money >= bill.totalDue} disabled={paying !== null} readOnly={!canEditGame} maxPaymentUsd={maxPaymentUsd} onPay={() => void onPay(bill, maxPaymentUsd)}>
          <Label color={C.paperMuted}>{`${bill.billingPeriod} · DUE ${timeLabel.format(bill.dueAt)}`}</Label>
          <Label color={C.paperMuted}>{`BASE ${moneyLabel.format(bill.amount)} · LATE FEE ${moneyLabel.format(bill.lateFeeAccrued)} (${Math.round(bill.aprRate * 100)}% / GAME DAY)`}</Label>
        </InvoiceBillCard>;
      })}
    </RuneView>
    {recentPayments.length === 0 ? null : <Stack gap={6} width={FULL}>
      <Label>RECENT PAYMENTS</Label>
      {recentPayments.map((bill) => <Muted key={bill._id} size={12}>{`${moneyLabel.format(bill.totalPaid)} · ${bill.billingPeriod} · ${bill.billType} · paid ${timeLabel.format(bill.paidAt)}`}</Muted>)}
    </Stack>}
  </Stack>;
}
