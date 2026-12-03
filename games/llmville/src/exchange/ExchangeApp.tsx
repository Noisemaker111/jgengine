/** @jsxImportSource @jgengine/core/ui/jsx */
import { useRef, useState, type ReactNode } from "@jgengine/core/ui/jsx";
import { formatModelStat } from "../models/formatModelStat";
import { Button, FULL, Muted, Stack, Text, useCompact } from "../ui/kit";
import { CapacityHost, FirmMarket, SpotMarket, WorkloadChoice } from "./CapacityMarket";
import { DatasetMarket } from "./DatasetMarket";
import { EquipmentMarket } from "./EquipmentMarket";
import { EvalMarket } from "./EvalMarket";
import { Action, Availability, Card, Choices, PriceForm, Screen, ScrollPage, Section, Terms, duration, exchangeFirmQuoteKey, price, time, type Actions, type Activity } from "./ExchangeViewParts";
import {
  type CheckpointManifestView,
  type CheckpointsView,
  type ComputeView,
  type ExchangeAdapter,
  type ExchangePageControl,
  type ExchangeReceiptView,
  type ExchangeScreen,
} from "./exchange";

const tabs = [{ id: "checkpoints", label: "Checkpoints" }, { id: "compute", label: "Compute" }, { id: "equipment", label: "Equipment" }, { id: "evals", label: "Evals" }, { id: "data", label: "Data" }] as const;
const computeModes = [{ id: "firm", label: "Firm" }, { id: "spot", label: "Interruptible" }, { id: "instant", label: "Instant" }, { id: "host", label: "Host" }] as const;
type Tab = (typeof tabs)[number]["id"];
function Manifest({ model }: { model: CheckpointManifestView }) {
  return <>
    <Terms>{`Base: ${model.baseName} · ${model.precision}`}</Terms>
    <Terms>{`Needs ${formatModelStat(model.vramGb)} GB GPU memory`}</Terms>
    {model.benchmark === undefined ? null : <Terms>{`Simulated benchmark: ${formatModelStat(model.benchmark)}`}</Terms>}
    {model.lineage === undefined ? null : <Muted width={FULL}>{model.lineage}</Muted>}
  </>;
}

const receiptStates: Record<ExchangeReceiptView["state"], string> = {
  purchased: "Purchased", paid: "Settled", booked: "Booked", refunded: "Refunded", completed: "Completed",
};
const receiptAmounts = { paid: "Paid", earned: "Earned", held: "Held", returned: "Returned" } as const;

function Receipts({ rows }: { rows: readonly ExchangeReceiptView[] }) {
  return <Section title="Your receipts">
    {rows.length === 0 ? <Muted width={FULL}>No receipts yet.</Muted> : null}
    {rows.map((receipt) => <Card key={receipt.id} name={receipt.name} tag={receiptStates[receipt.state]}>
      <Terms>{receipt.source}</Terms>
      {receipt.amount === undefined ? null : <Terms>{`${receiptAmounts[receipt.amount.kind]}: ${price(receipt.amount.cents)}`}</Terms>}
      {receipt.acceptedUnits === undefined ? null : <Terms>{`${receipt.acceptedUnits.count.toLocaleString()} ${receipt.acceptedUnits.label} accepted`}</Terms>}
      {receipt.endsAt === undefined ? null : <Muted width={FULL}>{`Window ends ${time.format(receipt.endsAt)}`}</Muted>}
    </Card>)}
  </Section>;
}

function More({ screen }: { screen: ExchangeScreen<unknown> }) {
  return <MoreRows page={screen.kind === "ready" ? screen.more : undefined} label="Load more offers" />;
}

function MoreRows({ page, label }: { page: ExchangePageControl | undefined; label: string }) {
  if (page === undefined) return null;
  return <Button width={FULL} minHeight={44} busy={page.loading} onPress={page.load}>{label}</Button>;
}

function Checkpoints({ data, actions, more, onOpenModels, onOpenGpuJobs }: {
  data: CheckpointsView; actions: Actions; more: ReactNode; onOpenModels: () => void; onOpenGpuJobs: () => void;
}) {
  const order = data.npcOrder;
  const deployNext = data.licenses.find(license => license.deployment.kind === "not-deployed" && license.deployment.deploy.kind === "ready");
  const buyNext = deployNext ? undefined : (data.offers.find(offer => offer.source === "player" && offer.buy.kind === "ready")
    ?? data.offers.find(offer => offer.buy.kind === "ready"));
  return <>
    <Muted width={FULL}>Buy a license to serve a fixed model version, without training it yourself. You can’t resell or modify that version.</Muted>
    <Section title="Checkpoint licenses">
      {data.npcApp === undefined ? null : <Card name={data.npcApp.name} tag="NPC APP DEMAND">
        <Terms>{data.npcApp.terms}</Terms>
      </Card>}
      {data.offers.length === 0 ? <Muted width={FULL}>No checkpoint offers right now.</Muted> : null}
      {data.offers.map((offer) => <Card key={offer.id} name={offer.model.name} tag={offer.source === "npc" ? "NPC CHECKPOINT" : "PLAYER CHECKPOINT"}>
        {offer.counterparty === undefined ? null : <Muted width={FULL}>{`From ${offer.counterparty}`}</Muted>}
        <Manifest model={offer.model} />
        <Terms>{`${price(offer.priceCents)} once · serving rights only`}</Terms>
        {offer.delist
          ? <Action actions={actions} available={offer.delist} label="Delist checkpoint" intent={{ kind: "delist-checkpoint", listingId: offer.id }} />
          : <Action actions={actions} available={offer.buy} primary={offer === buyNext} label={`Buy license · ${price(offer.priceCents)}`}
            intent={{ kind: "buy-checkpoint", listingId: offer.id, quotedPriceCents: offer.priceCents }} />}
      </Card>)}
      {more}
    </Section>
    <Section title="Your licenses">
      {data.licenses.length === 0 ? <Muted width={FULL}>You haven’t bought a license yet.</Muted> : null}
      {data.licenses.map((license) => <Card key={license.id} name={license.model.name} tag={license.deployment.kind === "deployed" ? "DEPLOYED IN THIS LAB" : "OWNED LICENSE"}>
        <Manifest model={license.model} />
        <Terms>{`Paid ${price(license.priceCents)} · serving rights only`}</Terms>
        {license.deployment.kind === "deployed" ?
          <Button width={FULL} minHeight={44} onPress={onOpenGpuJobs}>Open GPU jobs</Button>
          : <Action actions={actions} available={license.deployment.deploy} primary={license === deployNext} label="Deploy license" intent={{ kind: "deploy-license", licenseId: license.id }} />}
        <Muted width={FULL}>Assign compatible GPUs in GPU Jobs after deployment. Earnings come from accepted serving work.</Muted>
      </Card>)}
      <MoreRows page={data.moreLicenses} label="Load more licenses" />
    </Section>
    <Section title="Sell trained work">
      {order === undefined ? null : <Card name={order.name} tag="NPC MODEL ORDER">
        <Terms>{order.requirement}</Terms>
        <Terms>{`${price(order.priceCents)} per accepted checkpoint`}</Terms>
        <Availability value={order.availability} />
      </Card>}
      {data.models.length === 0 ? <Muted width={FULL}>Train and reveal a model to offer its checkpoint.</Muted> : null}
      {data.models.map((model) => <Card key={model.id} name={model.name} tag="YOUR MODEL">
        {model.list.kind === "ready" ?
          <PriceForm actions={actions} label="List checkpoint" createIntent={(priceCents) => ({ kind: "list-checkpoint", modelId: model.id, priceCents })} />
          : <Availability value={model.list} />}
        {model.sellToNpc?.kind === "ready" && model.earnsPeerCash !== undefined ? <Muted width={FULL}>{model.earnsPeerCash
          ? "This NPC order pays cash that you can use for player trades."
          : "This NPC order pays shop cash. Train with your lab’s own data to earn cash for player trades."}</Muted> : null}
        {order === undefined || model.sellToNpc === undefined ? null : <Action actions={actions}
          available={order.availability.kind === "blocked" ? order.availability : model.sellToNpc}
          label={`Fill NPC order · ${price(order.priceCents)}`}
          intent={{ kind: "sell-to-npc", orderId: order.id, modelId: model.id, quotedPriceCents: order.priceCents }} />}
      </Card>)}
      <MoreRows page={data.moreModels} label="Load more trained models" />
      <Button width={FULL} minHeight={44} onPress={onOpenModels}>Open Model library</Button>
    </Section>
    <Section title="Your checkpoint listings">
      {data.listings.length === 0 ? <Muted width={FULL}>No checkpoint listings yet.</Muted> : null}
      {data.listings.map((listing) => <Card key={listing.id} name={listing.name} tag={listing.status === "open" ? "LISTED" : "DELISTED"}>
        <Terms>{`${price(listing.priceCents)} per license`}</Terms>
        {listing.delist === undefined ? null : <Action actions={actions} available={listing.delist} label="Delist checkpoint" intent={{ kind: "delist-checkpoint", listingId: listing.id }} />}
      </Card>)}
    </Section>
    <Receipts rows={data.receipts} />
  </>;
}

const gpuStatus: Record<ComputeView["listings"][number]["status"], string> = {
  open: "AVAILABLE", active: "LEASED", settled: "SETTLED", refunded: "REFUNDED", withdrawn: "WITHDRAWN", expired: "EXPIRED",
};

type ComputeProps = { data: ComputeView; actions: Actions; more: ReactNode; onOpenGpuJobs: () => void };

function InstantCompute({ data, actions, more, onOpenGpuJobs }: ComputeProps) {
  const order = data.npcOrder;
  const rentable = data.offers.filter(offer => offer.availability.kind === "ready" && offer.quotes.kind === "ready"
    && offer.quotes.data.some(quote => quote.admission.kind === "ready"));
  const rentNext = rentable.find(offer => offer.source === "player") ?? rentable[0];
  return <>
    <Muted width={FULL}>Rent one GPU for one fine-tune. The card stays in the host’s rack, and you keep the trained model.</Muted>
    <Section title="Rent compute now">
      {data.offers.length === 0 ? <Muted width={FULL}>No GPU offers right now.</Muted> : null}
      {data.offers.map((offer) => <Card key={offer.id} name={offer.hardware} tag={offer.source === "npc" ? "NPC CLOUD SUPPLY" : "PLAYER GPU"}>
        {offer.counterparty === undefined ? null : <Muted width={FULL}>{`From ${offer.counterparty}`}</Muted>}
        <Terms>{`${offer.vramGb} GB GPU memory · ${duration(offer.durationMs)} dedicated`}</Terms>
        <Terms>{`${price(offer.priceCents)} held at booking, refunded if the run can’t be delivered.`}</Terms>
        {offer.expiresAt === undefined ? null : <Muted width={FULL}>{`Offer closes ${time.format(offer.expiresAt)}`}</Muted>}
        <Availability value={offer.availability} />
        {offer.availability.kind === "blocked" ? null : <Screen screen={offer.quotes}>{(quotes) => <>
          {quotes.length === 0 ? <Muted width={FULL}>No training quotes are available for this slot.</Muted> : null}
          {quotes.map((quote) => <Stack key={quote.id} width={FULL} gap={6} padding={[8, 0, 0, 0]}>
            <Text size={14} weight={800} width={FULL}>{quote.name}</Text>
            {quote.admission.kind === "ready" ? <>
              <Terms>{`Training ETA: ${duration(quote.admission.etaMs)}`}</Terms>
              {quote.admission.dataTokens === undefined ? null : <Terms>{`From your lab: ${quote.admission.dataTokens.toLocaleString()} tokens`}</Terms>}
              {quote.admission.suppliedDataTokens === undefined ? null : <Terms>{`Offer includes ${quote.admission.suppliedDataTokens.toLocaleString()} starter tokens.`}</Terms>}
            </> : null}
            <Action actions={actions} available={quote.admission} primary={offer === rentNext && quotes.find(item => item.admission.kind === "ready") === quote} label={`Rent & train · ${price(offer.priceCents)}`}
              intent={{ kind: "rent-and-train", offerId: offer.id, quotedPriceCents: offer.priceCents, baseModelId: quote.baseModelId,
                ...(quote.overtrainBracket === undefined ? {} : { overtrainBracket: quote.overtrainBracket }) }} />
          </Stack>)}
        </>}</Screen>}
      </Card>)}
      {more}
    </Section>
    <Section title="Offer idle GPUs">
      <Muted width={FULL}>A listing doesn’t earn money or reserve the GPU. Once leased, the card is exclusive to that job until settlement.</Muted>
      {order === undefined ? null : <Card name={order.name} tag="NPC GPU JOB">
        <Terms>{order.terms}</Terms>
        <Terms>{`${duration(order.durationMs)} dedicated · ${price(order.payoutCents)} on delivery`}</Terms>
        <Availability value={order.availability} />
      </Card>}
      {data.slots.length === 0 ? <Muted width={FULL}>No GPU slots to offer. Manage your installed cards in GPU Jobs.</Muted> : null}
      {data.slots.map((slot) => {
        const { rackId, slotIndex, offer } = slot;
        return <Card key={`${rackId}:${slotIndex}`} name={slot.name} tag="YOUR GPU SLOT">
          {offer.kind === "ready" ? <>
            <Terms>{`Fixed block: ${duration(offer.durationMs)}`}</Terms>
            <PriceForm actions={actions} label="List idle slot" createIntent={(priceCents) => ({ kind: "offer-gpu", rackId, slotIndex, priceCents, durationCode: offer.durationCode })} />
          </> : <Availability value={offer} />}
          {order === undefined || slot.acceptNpcWork === undefined ? null : <Action actions={actions}
            available={order.availability.kind === "blocked" ? order.availability : slot.acceptNpcWork}
            label="Accept NPC GPU job" intent={{ kind: "accept-npc-work", orderId: order.id, rackId, slotIndex }} />}
        </Card>;
      })}
      <Button width={FULL} minHeight={44} onPress={onOpenGpuJobs}>Open GPU jobs</Button>
    </Section>
    <Section title="Your GPU listings">
      {data.listings.length === 0 ? <Muted width={FULL}>No GPU listings yet.</Muted> : null}
      {data.listings.map((listing) => <Card key={listing.id} name={listing.hardware} tag={gpuStatus[listing.status]}>
        <Terms>{`${price(listing.priceCents)} · ${duration(listing.durationMs)} dedicated`}</Terms>
        {listing.endsAt === undefined ? null : <Muted width={FULL}>{`Window ends ${time.format(listing.endsAt)}`}</Muted>}
        {listing.withdraw === undefined ? null : <Action actions={actions} available={listing.withdraw} label="Withdraw offer" intent={{ kind: "withdraw-gpu", offerId: listing.id }} />}
      </Card>)}
      <MoreRows page={data.moreHost} label="Load older host activity" />
    </Section>
    <Receipts rows={data.receipts} />
    <MoreRows page={data.moreRenter} label="Load older rentals" />
  </>;
}

function Compute(props: ComputeProps) {
  const { data, actions } = props;
  const [mode, setMode] = useState<(typeof computeModes)[number]["id"]>("firm");
  const modes = computeModes.filter(({ id }) => id === "instant" || (id === "firm" ? data.firm !== undefined
    : id === "spot" ? data.spot !== undefined : data.slots.some((slot) => slot.capacity !== undefined)));
  const selected = modes.some(({ id }) => id === mode) ? mode : modes[0]?.id ?? "instant";
  return <>
    {modes.length < 2 ? null : <Stack width={FULL} padding={[0, 16, 4, 16]}><Choices options={modes} value={selected} select={setMode} /></Stack>}
    <ScrollPage key={selected}>
      {selected === "host" ? <CapacityHost slots={data.slots} actions={actions} />
        : selected === "instant" ? <InstantCompute {...props} /> : <>
          {data.workload === undefined ? null : <WorkloadChoice workload={data.workload} />}
          {selected === "spot" && data.spot !== undefined ? <Screen screen={data.spot}>{(spot) => <SpotMarket data={spot} actions={actions} />}</Screen>
            : data.firm === undefined ? null : <Screen screen={data.firm}>{(firm) => <FirmMarket data={firm} actions={actions} />}</Screen>}
        </>}
    </ScrollPage>
  </>;
}

export function ExchangeApp({ adapter, onOpenModels, onOpenGpuJobs }: {
  adapter?: ExchangeAdapter | undefined; onOpenModels: () => void; onOpenGpuJobs: () => void;
}) {
  const [tab, setTab] = useState<Tab>("checkpoints");
  const compact = useCompact();
  const [activity, setActivity] = useState<Activity>({ kind: "idle" });
  const inFlight = useRef(false);
  const actions: Actions = { activity, run: (intent) => {
    if (adapter === undefined || inFlight.current) return;
    inFlight.current = true;
    const key = JSON.stringify(intent);
    setActivity({ kind: "pending", key });
    void (async () => {
      try {
        const result = await adapter.onIntent(intent);
        const quoteKey = !result.ok && result.reason.code === "price-changed" ? exchangeFirmQuoteKey(intent) : undefined;
        setActivity(result.ok ? { kind: "accepted", key } : { kind: "error", key, ...(quoteKey ? { quoteKey } : {}), reason: result.reason });
      } catch {
        setActivity({ kind: "error", key, reason: { code: "connection" } });
      } finally {
        inFlight.current = false;
      }
    })();
  } };
  const equipment = adapter?.view.equipment;
  const evals = adapter?.view.evals;
  const data = adapter?.view.data;
  const visibleTabs = tabs.filter(({ id }) => (id !== "equipment" || equipment !== undefined)
    && (id !== "evals" || evals !== undefined) && (id !== "data" || data !== undefined));
  const splitTabs = compact && visibleTabs.length > 4;
  const selectedTab = visibleTabs.some(({ id }) => id === tab) ? tab : "checkpoints";
  return <Stack width={FULL} grow={1} gap={0}>
    <Stack width={FULL} gap={6} padding={[10, 16, 8, 16]}>
      <Choices options={splitTabs ? visibleTabs.slice(0, 3) : visibleTabs} value={selectedTab} select={setTab} idPrefix="exchange-tab-" />
      {splitTabs ? <Choices options={visibleTabs.slice(3)} value={selectedTab} select={setTab} idPrefix="exchange-tab-" /> : null}
    </Stack>
    {adapter === undefined ? <ScrollPage><Muted width={FULL}>Exchange data isn’t connected in this view.</Muted></ScrollPage>
      : selectedTab === "data" && data !== undefined ? (data.kind === "ready"
        ? <DatasetMarket board={data.data} actions={actions} onOpenGpuJobs={onOpenGpuJobs} />
        : <ScrollPage><Screen screen={data}>{() => null}</Screen></ScrollPage>)
      : selectedTab === "evals" && evals !== undefined ? (evals.kind === "ready"
        ? <EvalMarket board={evals.data} actions={actions} />
        : <ScrollPage><Screen screen={evals}>{() => null}</Screen></ScrollPage>)
      : selectedTab === "equipment" && equipment !== undefined ? <Screen screen={equipment}>{(data) =>
        <EquipmentMarket data={data} actions={actions} />
      }</Screen>
      : selectedTab === "checkpoints" ? <ScrollPage key="checkpoints"><Screen screen={adapter.view.checkpoints}>{(data) =>
          <Checkpoints data={data} actions={actions} more={<More screen={adapter.view.checkpoints} />} onOpenModels={onOpenModels} onOpenGpuJobs={onOpenGpuJobs} />}
        </Screen></ScrollPage>
      : <Screen screen={adapter.view.compute}>{(data) =>
        <Compute data={data} actions={actions} more={<More screen={adapter.view.compute} />} onOpenGpuJobs={onOpenGpuJobs} />
      }</Screen>}
  </Stack>;
}
