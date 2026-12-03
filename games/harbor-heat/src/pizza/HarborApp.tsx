/** @jsxImportSource @jgengine/core/ui/jsx */
import { useEffect, useMemo, useRef, useState } from "@jgengine/core/ui/jsx";
import { GameHost } from "@jgengine/core/shell/GameHost.draw";
import { GamePlayerShell } from "@jgengine/core/shell/GamePlayerShell.draw";
import type { GameContext } from "@jgengine/core/runtime/gameContext";
import type { MultiplayerSession } from "@jgengine/core/runtime/transport";
import { CrewDoor, CrewDoorContext, type CrewConnection } from "./CrewDoor";
import { game, makePizzaGame } from "./game.config";
import { dialPizzaRoom } from "./network/dialPizzaRoom";
import { goalFor, offeredOrder, receiptFor, screenStore } from "./runtime";

const editor = () => import("@jgengine/editor");

type PlayerProps = Pick<Parameters<typeof GamePlayerShell>[0], "playable" | "onContextReady">;

export function HarborPlayer(props: PlayerProps) {
  return <HarborApp embedded {...props} />;
}

export function HarborApp({ playable = game, onContextReady, embedded = false }: Partial<PlayerProps> & { embedded?: boolean }) {
  const [doorOpen, setDoorOpen] = useState(false);
  const [status, setStatus] = useState("");
  const [session, setSession] = useState<MultiplayerSession | null>(null);
  const close = useRef<(() => void) | null>(null);
  const current = useRef(0);
  const replica = useRef<GameContext | null>(null);
  const online = useMemo(() => {
    const playable = makePizzaGame("client");
    return { ...playable, loop: { ...playable.loop,
      onInit(ctx: GameContext) { playable.loop.onInit(ctx); replica.current = ctx; },
      onDispose(ctx: GameContext) { if (replica.current === ctx) replica.current = null; playable.loop.onDispose(ctx); },
    } };
  }, []);

  useEffect(() => () => close.current?.(), []);

  const crew = useMemo(() => ({
    joined: session !== null,
    enter() { setDoorOpen(true); setStatus(""); },
    leave() {
      current.current += 1;
      close.current?.();
      close.current = null;
      setSession(null);
      setDoorOpen(false);
      setStatus("");
    },
  }), [session]);

  function join(input: CrewConnection) {
    const attempt = ++current.current;
    close.current?.();
    close.current = null;
    try {
      if (location.protocol === "https:" && !input.endpoint.startsWith("wss:")) throw new Error("This page needs a secure wss:// room address.");
      const dial = dialPizzaRoom({
        ...input,
        onRoomLost() {
          if (current.current !== attempt) return;
          current.current += 1;
          close.current = null;
          setSession(null);
          setStatus("The host closed or this seat moved. Use your pass to rejoin.");
          setDoorOpen(true);
        },
      });
      close.current = dial.close;
      setStatus("Waiting for the host…");
      const { backend } = dial.session;
      setSession({ ...dial.session, backend: { ...backend, transport: {
        ...backend.transport,
        runCommand(args) {
          const ctx = replica.current;
          const given = args.input !== null && typeof args.input === "object" ? args.input : {};
          if (ctx === null || "orderId" in given) return backend.transport.runCommand(args);
          if (args.command === "pizza.use") {
            const receipt = screenStore.read(ctx).receipt ? receiptFor(ctx) : null;
            if (receipt !== null) return backend.transport.runCommand({ ...args, command: "pizza.receipt.fold", input: { orderId: receipt.orderId } });
            const goal = goalFor(ctx);
            if (goal !== null) return backend.transport.runCommand({ ...args, input: { ...given, orderId: goal.action.orderId, step: goal.label } });
            return Promise.resolve({ ok: false, reason: "no-ticket" });
          }
          if (args.command === "pizza.accept") {
            const offer = offeredOrder(ctx);
            if (offer !== undefined) return backend.transport.runCommand({ ...args, input: { ...given, orderId: offer.id } });
          }
          return backend.transport.runCommand(args);
        },
        async joinServer(args) {
          try {
            const outcome = await backend.transport.joinServer(args);
            if (current.current !== attempt) return outcome;
            if (outcome.ok) {
              setDoorOpen(false);
              setStatus("");
            } else {
              setStatus(outcome.reason === "full" ? "All four seats are taken." : "The room refused this seat. Check the host address and seat pass.");
              setSession(null);
              close.current?.();
              close.current = null;
            }
            return outcome;
          } catch {
            if (current.current === attempt) {
              setStatus("No reply from that room. Check the host address and seat pass.");
              setSession(null);
              close.current?.();
              close.current = null;
            }
            return { ok: false, reason: "closed" };
          }
        },
      } } });
    } catch (error) {
      setSession(null);
      setStatus(error instanceof Error ? error.message : "Room connection could not start.");
    }
  }

  const world = session === null ? playable : online;
  const shellKey = session?.userId ?? "solo";
  return <CrewDoorContext value={crew}>
    {embedded
      ? <GamePlayerShell key={shellKey} playable={world} multiplayer={session} {...(session === null && onContextReady !== undefined ? { onContextReady } : {})} />
      : <GameHost key={shellKey} playable={world} gameId="harbor-heat" editor={editor} multiplayer={session} />}
    {doorOpen ? <CrewDoor join={join} back={crew.leave} status={status} /> : null}
  </CrewDoorContext>;
}
