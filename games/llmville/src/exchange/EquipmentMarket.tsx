/** @jsxImportSource @jgengine/core/ui/jsx */
import { useState } from "@jgengine/core/ui/jsx";
import { Button, FULL, Muted, Row, Stack } from "../ui/kit";
import { Action, Availability, Card, Choice, Choices, PriceForm, ScrollPage, Section, Terms, amountLabels, duration, exactTime, price, type Actions } from "./ExchangeViewParts";
import type { EquipmentActivityView, EquipmentDurationCode, EquipmentKind, EquipmentLotInput, EquipmentView } from "./exchange";

const kinds = [{ id: "gpu", label: "GPU" }, { id: "rack", label: "Rack" }, { id: "rig", label: "Rig" }] as const;
const pages = [{ id: "auctions", label: "Auctions" }, { id: "sell", label: "Sell" }, { id: "activity", label: "Activity" }] as const;
const states: Record<EquipmentActivityView["state"], string> = {
  listed: "LISTED", held: "BID HELD", outbid: "OUTBID", settled: "SETTLED", claimed: "CLAIMED", unsold: "UNSOLD", returned: "RETURNED", canceled: "CANCELLED",
};

function SellEquipment({ data, actions, kind }: { data: EquipmentView; actions: Actions; kind: EquipmentKind }) {
  const { gpus, racks, coolers } = data.inventory;
  const [rackId, setRack] = useState("");
  const [gpuId, setGpu] = useState("");
  const [coolerId, setCooler] = useState("");
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [durationCode, setDuration] = useState<EquipmentDurationCode>("day");
  const rack = racks.find((row) => row.id === rackId && row.count > 0);
  const gpu = gpus.find((row) => row.id === gpuId && row.count > 0);
  const compatible = gpus.filter((row) => rack !== undefined && row.rackIds.includes(rack.id));
  const compatibleCoolers = coolers.filter((row) => rack !== undefined && row.rackIds.includes(rack.id) && rack.coolantTypes.includes(row.coolantType));
  const cooler = compatibleCoolers.find((row) => row.id === coolerId && row.count > 0);
  const usedSlots = compatible.reduce((total, row) => total + (quantities[row.id] ?? 0), 0);
  const rigFitsStock = rack !== undefined && usedSlots > 0 && usedSlots <= rack.slots
    && compatible.every((row) => (quantities[row.id] ?? 0) <= row.count);
  const term = data.durations.find((row) => row.code === durationCode) ?? data.durations[0];
  let lot: EquipmentLotInput | undefined;
  if (kind === "gpu" && gpu !== undefined) lot = { kind, gpuId: gpu.id };
  if (kind === "rack" && rack !== undefined) lot = { kind, rackId: rack.id };
  if (kind === "rig" && rack !== undefined && cooler !== undefined && rigFitsStock) {
    lot = { kind, rackId: rack.id, coolerId: cooler.id, gpuIds: compatible.flatMap((row) => Array<string>(quantities[row.id] ?? 0).fill(row.id)) };
  }
  if (data.list.kind === "blocked") return <Availability value={data.list} />;
  const rackNames = (ids: readonly string[]) => racks.filter((row) => ids.includes(row.id)).map((row) => row.name);
  const fromStock = (count: number) => `${count} in stock`;
  return <Stack width={FULL} gap={12}>
    {kind === "gpu" ? <Section title="Choose a GPU">
      {gpus.length === 0 ? <Muted width={FULL}>No loose GPUs available to list.</Muted> : null}
      {gpus.map((row) => <Card key={row.id} name={row.name}>
        <Terms>{`${fromStock(row.count)} · ${row.vramGb} GB · ${row.powerWatts} W`}</Terms>
        {rackNames(row.rackIds).length === 0 ? null : <Terms>{`Fits: ${rackNames(row.rackIds).join(", ")}`}</Terms>}
        <Choice label={`Select ${row.name}`} selected={gpuId === row.id} select={() => setGpu(row.id)} disabled={row.count < 1} width={FULL} />
      </Card>)}
    </Section> : <Section title="Choose a rack">
      {racks.length === 0 ? <Muted width={FULL}>No loose racks available to list.</Muted> : null}
      {racks.map((row) => <Card key={row.id} name={row.name}>
        <Terms>{`${fromStock(row.count)} · ${row.slots} GPU slots`}</Terms>
        <Terms>{`Cooling: ${row.coolantTypes.join(", ")}`}</Terms>
        <Choice label={`Select ${row.name}`} selected={rackId === row.id} width={FULL} disabled={row.count < 1}
          select={() => { if (rackId !== row.id) { setRack(row.id); setQuantities({}); setCooler(""); } }} />
      </Card>)}
    </Section>}
    {kind !== "rig" || rack === undefined ? null : <>
      <Section title="Add compatible GPUs">
        <Muted width={FULL}>{`${usedSlots} of ${rack.slots} slots selected`}</Muted>
        {compatible.length === 0 ? <Muted width={FULL}>No GPUs in stock fit this rack.</Muted> : null}
        {compatible.map((row) => {
          const quantity = quantities[row.id] ?? 0;
          return <Card key={row.id} name={row.name}>
            <Terms>{`${fromStock(row.count)} · ${row.vramGb} GB · ${row.powerWatts} W each`}</Terms>
            <Terms>{`Selected: ${quantity}`}</Terms>
            <Row width={FULL} gap={6}>
              <Button grow={1} minHeight={44} label={`Remove ${row.name}`} disabled={quantity === 0}
                onPress={() => setQuantities({ ...quantities, [row.id]: quantity - 1 })}>Remove</Button>
              <Button grow={1} minHeight={44} label={`Add ${row.name}`} disabled={quantity >= row.count || usedSlots >= rack.slots}
                onPress={() => setQuantities({ ...quantities, [row.id]: quantity + 1 })}>Add</Button>
            </Row>
          </Card>;
        })}
      </Section>
      <Section title="Choose compatible cooling">
        {compatibleCoolers.length === 0 ? <Muted width={FULL}>No coolers in stock fit this rack.</Muted> : null}
        {compatibleCoolers.map((row) => <Card key={row.id} name={row.name}>
          <Terms>{`${fromStock(row.count)} · ${row.coolantType}`}</Terms>
          <Terms>{`Removes up to ${row.capacityKw} kW of heat · draws ${row.powerWatts} W`}</Terms>
          <Choice label={`Select ${row.name}`} selected={coolerId === row.id} select={() => setCooler(row.id)} disabled={row.count < 1} width={FULL} />
        </Card>)}
      </Section>
    </>}
    {lot === undefined || term === undefined ? null : <Section title="Auction terms">
      <Choices options={data.durations.map((row) => ({ id: row.code, label: row.label }))} value={term.code} select={setDuration} />
      <Terms>{`Runs for ${duration(term.durationMs)}. Bids in the last ${duration(term.antiSnipeWindowMs)} can extend the auction by ${duration(term.antiSnipeExtensionMs)}, up to ${duration(term.maxExtensionMs)} total.`}</Terms>
      <Muted width={FULL}>Listed equipment is held until the auction ends or is cancelled. Rigs must fit the rack and use compatible cooling. Winners claim the individual parts into Storage.</Muted>
      <PriceForm actions={actions} label="List equipment" field="Opening bid in dollars" primary
        createIntent={(openingBidCents) => ({ kind: "list-equipment", lot, durationCode: term.code, openingBidCents })} />
    </Section>}
  </Stack>;
}

export function EquipmentMarket({ data, actions }: { data: EquipmentView; actions: Actions }) {
  const [page, setPage] = useState<(typeof pages)[number]["id"]>("auctions");
  const [kind, setKind] = useState<EquipmentKind>("gpu");
  const bidNext = data.lots.find((row) => row.bid.kind === "ready");
  const claimNext = data.activity.find((row) => row.claim?.kind === "ready");
  return <>
    <Stack width={FULL} padding={[0, 16, 4, 16]}><Choices options={pages} value={page} select={setPage} /></Stack>
    <ScrollPage key={page}>
    {page === "auctions" ? <Section title="Open equipment auctions">
      <Muted width={FULL}>Bid on loose GPUs, racks, or a complete rig. Your leading bid is held until you win or someone outbids you.</Muted>
      {data.earnedCashCents === undefined ? null : <Terms>{`Earned cash for bids: ${price(data.earnedCashCents)}`}</Terms>}
      {data.lots.length === 0 ? <Muted width={FULL}>No equipment lots are open right now.</Muted> : null}
      {data.lots.map((lot) => <Card key={lot.id} name={lot.name} tag={lot.kind === "gpu" ? "GPU" : lot.kind === "rack" ? "RACK" : "COMPLETE RIG"}>
        {lot.counterparty === undefined ? null : <Muted width={FULL}>{`From ${lot.counterparty}`}</Muted>}
        {lot.contents.map((item) => <Stack key={item.name} width={FULL} gap={3}>
          <Terms>{item.name}</Terms><Muted width={FULL}>{item.fit}</Muted><Muted width={FULL}>{item.power}</Muted>
        </Stack>)}
        <Terms>{`Due: ${exactTime.format(lot.dueAt)}`}</Terms>
        {lot.nextBidCents === null ? <Availability value={lot.bid} /> : <>
          <Terms>{`Next bid: at least ${price(lot.nextBidCents)}`}</Terms>
          <PriceForm actions={actions} label="Place equipment bid" field="Equipment bid in dollars" available={lot.bid}
          minimumCents={lot.nextBidCents} maximumCents={lot.maxBidCents} primary={lot === bidNext}
          createIntent={(bidCents) => ({ kind: "bid-equipment", lotId: lot.id, bidCents })} />
        </>}
      </Card>)}
    </Section> : page === "sell" ? <Section title="Sell from inventory">
      <Choices options={kinds} value={kind} select={setKind} />
      <SellEquipment key={kind} data={data} kind={kind} actions={actions} />
    </Section> : <Section title="Your equipment activity">
      {data.activity.length === 0 ? <Muted width={FULL}>No bids, sales, or claims yet.</Muted> : null}
      {data.activity.map((row) => <Card key={row.rowId ?? `${row.lotId}:${row.state}`} name={row.name} tag={states[row.state]}>
        {row.at === undefined ? null : <Muted width={FULL}>{exactTime.format(row.at)}</Muted>}
        {row.dueAt === undefined ? null : <Terms>{`Due: ${exactTime.format(row.dueAt)}`}</Terms>}
        {row.openingBidCents === undefined ? null : <Terms>{`Opening bid: ${price(row.openingBidCents)}`}</Terms>}
        {row.amount === undefined ? null : <Terms>{`${amountLabels[row.amount.kind]}: ${price(row.amount.cents)}`}</Terms>}
        {row.receipt === undefined ? null : <Terms>{row.receipt}</Terms>}
        {row.claim === undefined ? null : <Action actions={actions} available={row.claim} primary={row === claimNext} label="Claim equipment"
          intent={{ kind: "claim-equipment", lotId: row.lotId }} />}
        {row.cancel === undefined ? null : <Action actions={actions} available={row.cancel} label="Cancel auction" intent={{ kind: "cancel-equipment", lotId: row.lotId }} />}
      </Card>)}
    </Section>}
    </ScrollPage>
  </>;
}
