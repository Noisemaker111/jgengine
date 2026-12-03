/** @jsxImportSource @jgengine/core/ui/jsx */
import { useState } from "@jgengine/core/ui/jsx";
import { Button, Field, FULL, Muted, Stack, Text } from "../ui/kit";
import { Action, Availability, Card, Choice, PriceForm, Screen, Section, Terms, duration, exactTime, price, ready, type Actions } from "./ExchangeViewParts";
import { parseExchangePrice, type ComputeView, type FirmComputeView, type SpotComputeView } from "./exchange";

const firmStates: Record<FirmComputeView["reservations"][number]["status"], string> = {
  reserved: "RESERVED", active: "ACTIVE", completed: "COMPLETED", refunded: "REFUNDED", cancelled: "CANCELLED",
};
const spotStates: Record<SpotComputeView["jobs"][number]["status"], string> = {
  queued: "QUEUED", running: "RUNNING", paused: "PAUSED", detached: "CHECKPOINT READY", completed: "COMPLETED", cancelled: "CANCELLED",
};
const pauseReasons = {
  outbid: "Another bidder took the next slice.",
  firm: "A firm reservation took priority.",
  insufficient_funds: "Your lab couldn't cover the next slice.",
} as const;
const percent = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 });

export function WorkloadChoice({ workload }: { workload: NonNullable<ComputeView["workload"]> }) {
  const [open, setOpen] = useState(false);
  const selection = workload.options.find((row) => row.id === workload.selectedId);
  return <Card name="Training workload">
    <Terms>{selection?.name ?? "Choose a base model and fine-tune size to check fit."}</Terms>
    <Button width={FULL} minHeight={44} onPress={() => setOpen(!open)}>{open ? "Close workload choices" : "Change workload"}</Button>
    {open ? workload.options.map((row) => <Choice key={row.id} label={row.name} selected={row === selection} width={FULL}
      select={() => { workload.select(row.id); setOpen(false); }} />) : null}
  </Card>;
}

function Window({ startsAt, endsAt }: { startsAt: number; endsAt: number }) {
  return <>
    <Terms>{`Starts: ${exactTime.format(startsAt)}`}</Terms>
    <Terms>{`Ends: ${exactTime.format(endsAt)}`}</Terms>
  </>;
}

export function FirmMarket({ data, actions }: { data: FirmComputeView; actions: Actions }) {
  const bookNext = data.offers.find((offer) => offer.availability.kind === "ready" && offer.quotes.kind === "ready"
    && offer.quotes.data.some((quote) => quote.admission.kind === "ready"));
  return <>
    <Section title="Firm reservations">
      <Muted width={FULL}>Book an exact slot window. It won’t be interrupted by spot bids. The full price is held at booking; unused cash is returned after delivery.</Muted>
      {data.offers.length === 0 ? <Muted width={FULL}>No firm windows available right now.</Muted> : null}
      {data.offers.map((offer) => <Card name={offer.hardware} tag="FIRM WINDOW" key={offer.id}>
        <Window startsAt={offer.startsAt} endsAt={offer.endsAt} />
        <Terms>{`${offer.vramGb} GB GPU memory · ${duration(offer.endsAt - offer.startsAt)} reserved`}</Terms>
        <Terms>{`Full price: ${price(offer.priceCents)}`}</Terms>
        {offer.availability.kind === "blocked" ? <Availability value={offer.availability} /> : <Screen screen={offer.quotes}>{(quotes) => <>
          {quotes.length === 0 ? <Muted width={FULL}>Choose a workload to see whether it fits this window.</Muted> : null}
          {quotes.map((quote) => <Stack key={quote.id} width={FULL} gap={5}>
            <Text size={14} weight={800} width={FULL}>{quote.name}</Text>
            {quote.admission.kind === "ready" ? <>
              <Terms>{`Bounded training ETA: ${duration(quote.admission.etaMs)} of this window`}</Terms>
              {quote.admission.dataTokens === undefined ? null : <Terms>{`Data reserved: ${quote.admission.dataTokens.toLocaleString()} tokens`}</Terms>}
            </> : null}
            <Action actions={actions} available={quote.admission} label={`Reserve firm · ${price(offer.priceCents)}`}
              primary={offer === bookNext && quotes.find((item) => item.admission.kind === "ready") === quote}
              intent={{ kind: "reserve-firm", offerId: offer.id, startsAt: offer.startsAt, endsAt: offer.endsAt,
                quotedPriceCents: offer.priceCents, baseModelId: quote.baseModelId,
                ...(quote.overtrainBracket === undefined ? {} : { overtrainBracket: quote.overtrainBracket }) }} />
          </Stack>)}
        </>}</Screen>}
      </Card>)}
    </Section>
    <Section title="Your firm reservations">
      {data.reservations.length === 0 ? <Muted width={FULL}>No reservations yet.</Muted> : null}
      {data.reservations.map((row) => <Card name={row.name} tag={firmStates[row.status]} key={row.id}>
        <Muted width={FULL}>{row.role === "host" ? "You host this window" : "You booked this window"}</Muted>
        <Window startsAt={row.startsAt} endsAt={row.endsAt} />
        <Terms>{`Full price: ${price(row.priceCents)}`}</Terms>
        {row.heldCents > 0 ? <Terms>{`Held: ${price(row.heldCents)}`}</Terms> : null}
        {row.status === "completed" ? <Terms>{`${row.role === "host" ? "Earned" : "Paid"}: ${price(row.paidCents)}`}</Terms> : null}
        {row.role === "renter" && row.returnedCents > 0 ? <Terms>{`Returned: ${price(row.returnedCents)}`}</Terms> : null}
      </Card>)}
    </Section>
  </>;
}

export function SpotMarket({ data, actions }: { data: SpotComputeView; actions: Actions }) {
  const hasDetached = data.jobs.some(job => job.reattach !== undefined);
  const rebidNext = data.jobs.find((job) => job.rebid?.availability.kind === "ready");
  const bidNext = rebidNext === undefined ? data.offers.find((offer) => offer.availability.kind === "ready" && offer.quotes.kind === "ready"
    && offer.quotes.data.some((quote) => quote.admission.kind === "ready")) : undefined;
  return <>
    {!hasDetached ? <Section title="Interruptible GPU time">
      <Muted width={FULL}>Spot time has no promised finish. Your bid caps what you pay per slice; only one slice is held at a time. A higher bid or a firm booking can pause training between slices, without losing saved work.</Muted>
      {data.offers.length === 0 ? <Muted width={FULL}>No interruptible slots available right now.</Muted> : null}
      {data.offers.map((offer) => <Card key={offer.id} name={offer.slot} tag="SPOT SLOT">
        <Terms>{`${offer.vramGb} GB GPU memory · ${offer.sliceSeconds} sec per slice`}</Terms>
        <Terms>{`Bid floor: ${price(offer.floorCents)} per slice`}</Terms>
        {offer.leadingBidCents === undefined ? null : <Terms>{`Leading bid: ${price(offer.leadingBidCents)} per slice`}</Terms>}
        {offer.availability.kind === "blocked" ? <Availability value={offer.availability} /> : <Screen screen={offer.quotes}>{(quotes) => <>
          {quotes.length === 0 ? <Muted width={FULL}>Choose a workload to check GPU fit.</Muted> : null}
          {quotes.map((quote) => <Stack key={quote.id} width={FULL} gap={5}>
            <Text size={14} weight={800} width={FULL}>{quote.name}</Text>
            <PriceForm actions={actions} label="Bid for spot time" field="Spot bid per slice in dollars" available={quote.admission}
              minimumCents={offer.floorCents} maximumCents={offer.maxBidCents}
              primary={offer === bidNext && quotes.find((item) => item.admission.kind === "ready") === quote}
              createIntent={(bidCents) => ({ kind: "bid-spot", offerId: offer.id, bidCents, baseModelId: quote.baseModelId,
                ...(quote.overtrainBracket === undefined ? {} : { overtrainBracket: quote.overtrainBracket }) })} />
          </Stack>)}
        </>}</Screen>}
      </Card>)}
    </Section> : null}
    <Section title="Your spot activity">
      {data.jobs.length === 0 ? <Muted width={FULL}>No spot jobs yet.</Muted> : null}
      {data.jobs.map((job) => {
        const { rebid } = job;
        return <Card key={job.bookingId} name={job.name} tag={spotStates[job.status]}>
        {job.role === "host" ? <Muted width={FULL}>Hosted on your GPU</Muted> : null}
        {job.status === "paused" && job.pauseReason !== undefined ? <Terms>{pauseReasons[job.pauseReason]}</Terms> : null}
        <Terms>{`${job.status === "running" ? "Work so far" : "Saved work"}: ${duration(job.workedMs)}${job.progress === undefined ? "" : ` · ${percent.format(job.progress)} complete`}`}</Terms>
        {job.checkpointAt === undefined ? null : <Muted width={FULL}>{`Checkpoint saved ${exactTime.format(job.checkpointAt)}`}</Muted>}
        {job.bidCents === undefined ? null : <Terms>{`Bid: ${price(job.bidCents)} per slice`}</Terms>}
        <Terms>{`Held: ${price(job.heldCents)} · ${job.role === "host" ? "Earned" : "Paid"}: ${price(job.paidCents)}`}</Terms>
        {job.returnedCents === undefined ? null : <Terms>{`Returned: ${price(job.returnedCents)}`}</Terms>}
        {rebid === undefined ? null : <PriceForm actions={actions} label="Rebid saved job" field="Rebid per slice in dollars"
          available={rebid.availability} minimumCents={rebid.floorCents} maximumCents={rebid.maxBidCents} primary={job === rebidNext}
          createIntent={(bidCents) => ({
            kind: "rebid-spot", bookingId: job.bookingId, bidCents, expectedRevision: rebid.expectedRevision,
          })} />}
        {job.reattach === undefined ? null : <>
          <Muted width={FULL}>The previous slot closed. Continue this checkpoint on a compatible GPU without buying the data again.</Muted>
          {job.reattach.length === 0 ? <Terms>No compatible GPU is available right now.</Terms> : null}
          {job.reattach.map(offer => <Stack key={offer.offerId} width={FULL} gap={5}>
            <Terms>{`${offer.hardware} · ${offer.vramGb} GB · from ${price(offer.floorCents)} per slice`}</Terms>
            <PriceForm actions={actions} label="Continue saved job" field="Bid for replacement slot in dollars"
              available={offer.availability} minimumCents={offer.floorCents} maximumCents={offer.maxBidCents} primary={offer.availability.kind === "ready"}
              createIntent={bidCents => ({ kind: "reattach-spot", bookingId: job.bookingId, offerId: offer.offerId, bidCents })} />
          </Stack>)}
        </>}
        {job.cancel === undefined ? null : <Action actions={actions} available={job.cancel} label={job.status === "detached" ? "Discard saved job" : "Cancel spot job"}
          intent={{ kind: "cancel-spot", bookingId: job.bookingId }} />}
        </Card>;
      })}
    </Section>
  </>;
}

function CapacityPrices({ actions, rackId, slotIndex, primary }: { actions: Actions; rackId: string; slotIndex: number; primary: boolean }) {
  const [spot, setSpot] = useState("");
  const [firm, setFirm] = useState("");
  const minBidCents = parseExchangePrice(spot);
  const firmPriceCents = parseExchangePrice(firm);
  const error = (draft: string, cents: number | null) => draft !== "" && cents === null ? "Enter a positive price with up to two decimal places." : undefined;
  return <Stack width={FULL} gap={6}>
    <Field label="Spot floor per slice in dollars" value={spot} maxLength={20} onChange={setSpot} error={error(spot, minBidCents) ?? null} />
    <Field label="Full firm price in dollars" value={firm} maxLength={20} onChange={setFirm} error={error(firm, firmPriceCents) ?? null} />
    <Action actions={actions} available={ready} label="List capacity" primary={primary} disabled={minBidCents === null || firmPriceCents === null}
      intent={{ kind: "offer-capacity", rackId, slotIndex, minBidCents: minBidCents ?? 0, firmPriceCents: firmPriceCents ?? 0 }} />
  </Stack>;
}

export function CapacityHost({ slots, actions }: { slots: ComputeView["slots"]; actions: Actions }) {
  const next = slots.find((slot) => slot.capacity?.kind === "new" && slot.capacity.list.kind === "ready");
  return <Section title="Host GPU capacity">
    <Muted width={FULL}>Offer an idle installed GPU for spot slices and firm reservations. Listing pins the card and rack hardware and cooling until the offer is released, so the quoted rate stays valid.</Muted>
    {slots.length === 0 ? <Muted width={FULL}>No installed GPU slots to offer.</Muted> : null}
    {slots.map((slot) => {
      const { rackId, slotIndex, name, capacity } = slot;
      return capacity === undefined ? null :
      <Card key={`${rackId}:${slotIndex}`} name={name} tag={capacity.kind === "retiring" ? "WITHDRAWING" : capacity.kind === "listed" ? "CAPACITY LISTED" : "YOUR GPU SLOT"}>
        {capacity.kind === "retiring" ? <Muted width={FULL}>The funded spot slice is finishing. This GPU will be free when it settles.</Muted>
          : capacity.kind === "listed" ? <Action actions={actions} available={capacity.withdraw} label="Withdraw capacity"
          intent={{ kind: "withdraw-capacity", offerId: capacity.offerId }} /> : capacity.list.kind === "blocked" ?
          <Availability value={capacity.list} /> : <CapacityPrices actions={actions} rackId={rackId} slotIndex={slotIndex} primary={slot === next} />}
      </Card>;
    })}
  </Section>;
}
