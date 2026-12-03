/** @jsxImportSource @jgengine/core/ui/jsx */
import { useQuery } from "@jgengine/cloudflare/react";
import { api } from "@llmville/backend/src/api";
import type { Id } from "@llmville/backend/src/dataModel";
import { Button, C, Text } from "../../ui/kit";

export function BillWarning({ gameId, onOpen }: { gameId: Id<"games">; onOpen: () => void }) {
  const bills = useQuery(api.bills.list, { gameId });
  if (bills === undefined || bills.length === 0) return null;
  const status = bills.some((bill) => bill.isOverdue) ? "Bills past due" : "Unpaid lab bills";
  return <Button tone="secondary" onPress={onOpen} label={`Review lab bills: ${status}`}>
    <Text size={12} weight={800} color={C.amber}>{status}</Text>
  </Button>;
}
