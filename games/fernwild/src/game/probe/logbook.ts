import type { GameContext } from "@jgengine/core/runtime/gameContext";
import {
  logbookView,
  nearestUnreadNote,
} from "../logbook";
import type { ProbeFrame } from "./frame";

/** What proofs and flows read about logbook: its part of the capture probe. */
export function logbookProbe(ctx: GameContext, { here, sight }: ProbeFrame) {
  const logbook = logbookView(ctx);
  return {
    speciesSeen: logbook.species.seen,
    speciesTotal: logbook.species.total,
    itemsSeen: logbook.items.seen,
    itemsTotal: logbook.items.total,
    notesSeen: logbook.notes.seen,
    notesTotal: logbook.notes.total,
    tamesSeen: logbook.tames.seen,
    tamesTotal: logbook.tames.total,
    // The nearest explorer note not yet read.
    ...sight("note", nearestUnreadNote(ctx, here, 4000)),
  };
}
