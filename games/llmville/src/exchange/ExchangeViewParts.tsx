/** @jsxImportSource @jgengine/core/ui/jsx */
import { useEffect, useRef, useState, type ReactNode } from "@jgengine/core/ui/jsx";
import { RuneView } from "@jgengine/core/ui/rune/primitives.view";
import { Button, C, ErrorText, Field, FULL, Heading, Label, Muted, Panel, Row, Stack, Text } from "../ui/kit";
import {
  exchangeFailureText,
  parseExchangePrice,
  type ExchangeAvailability,
  type ExchangeFailure,
  type ExchangeIntent,
  type ExchangeScreen,
} from "./exchange";

export type Activity = { kind: "idle" } | { kind: "pending" | "accepted"; key: string }
  | { kind: "error"; key: string; quoteKey?: string; reason: ExchangeFailure };
export type Actions = { activity: Activity; run: (intent: ExchangeIntent) => void };

export function exchangeFirmQuoteKey(intent: ExchangeIntent): string | undefined {
  return intent.kind === "reserve-firm" ? JSON.stringify([intent.offerId, intent.baseModelId, intent.overtrainBracket]) : undefined;
}

const money = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD" });
export const time = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
export const exactTime = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit", timeZoneName: "short" });
export const price = (cents: number): string => money.format(cents / 100);
export const ready: ExchangeAvailability = { kind: "ready" };
export const amountLabels = { paid: "Paid", earned: "Earned", held: "Held", returned: "Returned" } as const;
export function duration(ms: number): string {
  const seconds = Math.ceil(ms / 1000);
  if (seconds === 0) return "0 sec";
  if (seconds % 3_600 === 0) return `${seconds / 3_600} hr`;
  return seconds % 60 === 0 ? `${seconds / 60} min` : `${seconds} sec`;
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return <Stack width={FULL} gap={8}>
    <Heading size={18} width={FULL}>{title}</Heading>
    {children}
  </Stack>;
}

export function Card({ id, name, tag, children }: { id?: string; name: string; tag?: string; children: ReactNode }) {
  return <Panel {...(id === undefined ? {} : { id })} shell="inset" width={FULL} padding={12} gap={8}>
    {tag === undefined ? null : <Label color={C.teal} width={FULL}>{tag}</Label>}
    <Text size={16} weight={800} width={FULL}>{name}</Text>
    {children}
  </Panel>;
}

export function Terms({ children }: { children: string }) {
  return <Text size={14} width={FULL}>{children}</Text>;
}

export function Availability({ value }: { value: ExchangeAvailability }) {
  return value.kind === "blocked" ? <Muted width={FULL}>{exchangeFailureText(value.reason)}</Muted> : null;
}

export function Action({ actions, intent, available, label, id, disabled = false, primary = false }: {
  actions: Actions; intent: ExchangeIntent; available: ExchangeAvailability; label: string; id?: string | undefined; disabled?: boolean; primary?: boolean;
}) {
  const { activity, run } = actions;
  const here = activity.kind !== "idle" && activity.key === JSON.stringify(intent);
  const matchingQuoteError = activity.kind === "error" && activity.quoteKey !== undefined && activity.quoteKey === exchangeFirmQuoteKey(intent);
  const blocked = disabled || available.kind === "blocked" || activity.kind === "pending";
  return <Stack width={FULL} gap={4}>
    <Button {...(id === undefined ? {} : { id })} tone={primary ? "primary" : "secondary"} width={FULL} minHeight={44} busy={here && activity.kind === "pending"} busyLabel="Working…" label={label}
      disabled={blocked} onPress={() => { if (!blocked) run(intent); }}>{label}</Button>
    <Availability value={available} />
    {here && activity.kind === "accepted" ? <Text role="status" size={13} color={C.teal} width={FULL}>Request accepted.</Text> : null}
    {(here || matchingQuoteError) && activity.kind === "error" ? <ErrorText width={FULL}>{exchangeFailureText(activity.reason)}</ErrorText> : null}
  </Stack>;
}

export function PriceForm({ actions, label, createIntent, id, fieldId, field = "Price in dollars", minimumCents, maximumCents, available = ready, primary, clearOnAccepted }: {
  actions: Actions; label: string; createIntent: (priceCents: number) => ExchangeIntent;
  id?: string | undefined; fieldId?: string | undefined;
  field?: string; minimumCents?: number | undefined; maximumCents?: number | undefined; available?: ExchangeAvailability; primary?: boolean; clearOnAccepted?: boolean;
}) {
  const [draft, setDraft] = useState("");
  const submission = useRef<{ key: string; before: Activity } | null>(null);
  const { activity } = actions;
  const cents = parseExchangePrice(draft);
  const intent = createIntent(cents ?? 0);
  const confirmed = activity.kind === "accepted" && activity !== submission.current?.before && activity.key === submission.current?.key;
  const submitted = confirmed && cents !== null && activity.key === JSON.stringify(intent);
  useEffect(() => {
    if (!confirmed) return;
    submission.current = null;
    if (submitted) setDraft("");
  }, [confirmed, submitted]);
  const reason: ExchangeFailure | undefined = available.kind === "blocked" ? available.reason
    : draft !== "" && cents === null ? { code: "denied", message: "Enter a positive price with up to two decimal places." }
    : cents !== null && minimumCents !== undefined && cents < minimumCents ? { code: "denied", message: `Enter at least ${price(minimumCents)}.` }
    : cents !== null && maximumCents !== undefined && cents > maximumCents ? { code: "insufficient-funds" }
    : undefined;
  return <Stack width={FULL} gap={6}>
    {available.kind === "blocked" ? null : <Field {...(fieldId === undefined ? {} : { id: fieldId })} label={field} value={draft} placeholder="12.50" maxLength={20}
      onChange={(value) => { submission.current = null; setDraft(value); }} />}
    <Action actions={{ activity, run: (request) => {
      if (clearOnAccepted === true) submission.current = { key: JSON.stringify(request), before: activity };
      actions.run(request);
    } }} intent={intent} label={label} id={id} disabled={cents === null || submitted} primary={primary === true}
      available={reason === undefined ? ready : { kind: "blocked", reason }} />
  </Stack>;
}

export function Choice({ label, id, selected, select, width, grow, disabled }: {
  label: string; id?: string | undefined; selected: boolean; select: () => void; width?: typeof FULL; grow?: number; disabled?: boolean;
}) {
  return <Button {...(id === undefined ? {} : { id })} minHeight={44} padding={[8, 8, 8, 8]} label={label} onPress={select} disabled={disabled === true}
    {...(width === undefined ? {} : { width })} {...(grow === undefined ? {} : { grow })}
    {...(selected ? { fill: "#5fc2a828", border: { width: 1, color: C.teal } } : {})}>
    <Text size={14} weight={800} color={selected ? C.teal : C.cream}>{label}</Text>
  </Button>;
}

export function Choices<T extends string>({ options, value, select, idPrefix }: {
  options: readonly { id: T; label: string }[]; value: T; select: (id: T) => void; idPrefix?: string;
}) {
  return <Row width={FULL} gap={6}>
    {options.map(({ id, label }) => <Choice key={id} id={idPrefix === undefined ? undefined : `${idPrefix}${id}`} label={label} selected={value === id} select={() => select(id)} grow={1} />)}
  </Row>;
}

export function ScrollPage({ children }: { children: ReactNode }) {
  return <RuneView scroll grow={1} width={FULL} padding={[8, 16, 24, 16]} gap={16}>{children}</RuneView>;
}

export function Screen<T>({ screen, children }: { screen: ExchangeScreen<T>; children: (data: T) => ReactNode }) {
  if (screen.kind === "loading") return <Muted role="status" width={FULL}>Loading current exchange terms…</Muted>;
  if (screen.kind === "error") return <ErrorText width={FULL}>{exchangeFailureText(screen.reason)}</ErrorText>;
  return children(screen.data);
}
