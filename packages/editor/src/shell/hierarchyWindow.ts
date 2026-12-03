import { virtualWindow } from "../useStoreSelector";

/** Mount visible rows plus pinned interactions, preserving the full native scroll extent. @internal */
export function hierarchyWindow(
  scrollTop: number, viewportHeight: number, rowHeight: number, rowCount: number, pinned: readonly number[],
): ({ row: number } | { gap: number; height: number })[] {
  const { start, end } = virtualWindow(scrollTop, Math.max(1, viewportHeight), rowHeight, rowCount);
  const indexes = new Set(pinned.filter(index => index >= 0 && index < rowCount));
  for (let index = start; index < end; index++) indexes.add(index);

  const slots: ReturnType<typeof hierarchyWindow> = [];
  let cursor = 0;
  for (const row of [...indexes].sort((a, b) => a - b)) {
    if (row > cursor) slots.push({ gap: cursor, height: (row - cursor) * rowHeight });
    slots.push({ row });
    cursor = row + 1;
  }
  if (cursor < rowCount) slots.push({ gap: cursor, height: (rowCount - cursor) * rowHeight });
  return slots;
}
