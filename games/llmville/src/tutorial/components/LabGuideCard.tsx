/** @jsxImportSource @jgengine/core/ui/jsx */
import { Button, C, FULL, Icon, Muted, Panel, Row, Stack, Text } from "../../ui/kit";
import type { LabGuideState } from "../labGuide";

/** The HUD's lab guide: what to do next and the one button that does it. */
export function LabGuideCard({ guide, canEdit }: { guide: LabGuideState; canEdit: boolean }) {
  return <Panel shell="toast" width={FULL} gap={8} padding={16} label="Lab guide">
    <Row gap={6}><Icon name="sparkles" size={14} color={C.teal} /><Text size={12} weight={700} color={C.teal}>{guide.heading}</Text></Row>
    <Text size={16} weight={700}>{guide.title}</Text>
    <Muted size={12} color={C.creamDim}>{guide.detail}</Muted>
    {guide.primary === null ? null : <Button tone="primary" width={FULL} justify="between" disabled={!canEdit} label={guide.primary.label} onPress={guide.primary.action}>
      <Text weight={800} color={C.ink} grow={1} shrink>{guide.primary.label}</Text>
      <Icon name="next" size={16} color={C.ink} />
    </Button>}
    {guide.choices === undefined ? null : <Row width={FULL} items="stretch" gap={8}>
      {guide.choices.map((entry) => <Button key={entry.label} tone="secondary" grow={1} width={{ fraction: 0.5 }} padding={8} label={entry.label} onPress={entry.action}>
        <Stack width={FULL} gap={4}>
          <Text weight={800} color={C.teal}>{entry.label}</Text>
          <Muted size={11} color={C.creamDim}>{entry.detail}</Muted>
        </Stack>
      </Button>)}
    </Row>}
    {guide.controls === undefined ? null : <Row gap={4} width={FULL}>
      {guide.controls.map((entry) => <Button key={entry.label} tone="link" minHeight={36} padding={[4, 8, 4, 8]} onPress={entry.action}>{entry.label}</Button>)}
    </Row>}
  </Panel>;
}
