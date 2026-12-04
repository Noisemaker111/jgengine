/** @jsxImportSource @jgengine/core/ui/jsx */
import { RuneView } from "@jgengine/core/ui/rune/primitives.view";
import { useGameStore } from "@jgengine/core/ui/hooks.view";

import { editorLayers } from "../../editorLayers";
import { campaign } from "../campaign";
import { towerDef, TOWER_IDS } from "../entities/towers/catalog";
import { HIRE_DUES, isHired, townRank, TOWN_UPGRADES, TRAINING, trainingCost, trainingRank, unionRefusal } from "../union";
import { GameButton } from "@jgengine/core/ui/game/parts.view";
import { GOLD, Glyph, icon, Label, Row, Text } from "./look";

/**
 * The union hall between days: dues on hand, the trades still to hire (cheapest first), training
 * for the trades on the crew, and the town's upgrades. Every button runs `union.buy`.
 */
export function UnionHall() {
  const state = useGameStore((c) => campaign.read(c));
  const dues = state.union.dues;
  const toHire = Object.keys(HIRE_DUES).filter((kind) => !isHired(state, kind)).sort((a, b) => HIRE_DUES[a]! - HIRE_DUES[b]!);
  const crew = TOWER_IDS.filter((kind) => isHired(state, kind));
  return <RuneView gap={8} padding={[10, 0, 4, 0]} label="Union hall">
    <Row justify="between" gap={8}>
      <Row gap={5}><Glyph name="megaphone" size={14} color={GOLD} /><Text family="Bungee" size={13}>{`Union Hall · ${dues} dues`}</Text></Row>
      <Text textStyle="small">Days pay dues</Text>
    </Row>
    <RuneView layout="grid" columns={3} responsive={{ phone: { columns: 1 } }} gap={8}>
      <RuneView gap={4}>
        <Label>New hires</Label>
        {toHire.length === 0 ? <Text textStyle="small">Every trade is in</Text> : toHire.slice(0, 5).map((kind) => {
          const def = towerDef(kind, editorLayers), refusal = unionRefusal(state, { hire: kind });
          return <GameButton key={kind} size="sm" icon={icon(def.icon)} opacity={refusal === null ? 1 : 0.6}
            tooltip={`${def.label}: ${def.role}${refusal === null ? "" : ` — ${refusal}`}`} label={def.label} detail={`${HIRE_DUES[kind]} dues`} command={{ name: "union.buy", input: { hire: kind } }} />;
        })}
      </RuneView>
      <RuneView gap={4}>
        <Label>{`Training · +${Math.round(TRAINING.damage * 100)}%`}</Label>
        <RuneView gap={4} scroll maxHeight={170}>
          {crew.map((kind) => {
            const def = towerDef(kind, editorLayers), rank = trainingRank(state, kind), refusal = unionRefusal(state, { train: kind });
            return <GameButton key={kind} size="sm" tone={rank > 0 ? "primary" : "secondary"} opacity={refusal === null ? 1 : 0.6}
              tooltip={refusal ?? `Train ${def.label}: +${Math.round(TRAINING.damage * 100)}% damage`} label={def.label}
              detail={rank >= TRAINING.maxRank ? "max" : `${rank}/${TRAINING.maxRank} · ${trainingCost(state, kind)} dues`} command={{ name: "union.buy", input: { train: kind } }} />;
          })}
        </RuneView>
      </RuneView>
      <RuneView gap={4}>
        <Label>Town upgrades</Label>
        {TOWN_UPGRADES.map((upgrade) => {
          const rank = townRank(state, upgrade.id), refusal = unionRefusal(state, { town: upgrade.id });
          return <GameButton key={upgrade.id} size="sm" tone={rank > 0 ? "primary" : "secondary"} opacity={refusal === null || rank > 0 ? 1 : 0.6}
            tooltip={`${upgrade.detail}${refusal === null ? "" : ` — ${refusal}`}`} label={upgrade.label}
            detail={rank >= upgrade.maxRank ? "built" : `${upgrade.dues} dues`} command={{ name: "union.buy", input: { town: upgrade.id } }} />;
        })}
      </RuneView>
    </RuneView>
  </RuneView>;
}
