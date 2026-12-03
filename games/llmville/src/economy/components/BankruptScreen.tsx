/** @jsxImportSource @jgengine/core/ui/jsx */
import { RuneView } from "@jgengine/core/ui/rune/primitives.view";

import { Button, C, FULL, Logo, Muted, Panel, Text } from "../../ui/kit";
import { DISPLAY } from "../../ui/theme";

/** Acknowledges a reset recorded before automatic liquidation was removed. */
export function BankruptScreen({ isDismissing, onDismiss }: { isDismissing: boolean; onDismiss: () => void }) {
  return <RuneView anchor="fill" fill="#000000cc" modal label="Previous lab reset">
    <RuneView anchor="center" width={448} responsive={{ phone: { width: 340 } }} items="center" gap={24}>
      <Logo stacked size="lg" />
      <Panel shell="inset" width={FULL} gap={12} padding={24} fill="#e8836b14" border={{ width: 1, color: "#e8836b59" }}>
        <Text family={DISPLAY} size={18} weight={800}>Previous lab reset</Text>
        <Muted size={14}>Your lab was reset by the old billing rules. Going forward, overdue bills stay open and won’t sell your gear or reset your lab.</Muted>
        <Muted size={12} color={C.faint}>Continuing only dismisses this notice. It won’t restart the lab.</Muted>
        <Button tone="primary" width={FULL} busy={isDismissing} busyLabel="Dismissing…" onPress={onDismiss}>Continue</Button>
      </Panel>
    </RuneView>
  </RuneView>;
}
