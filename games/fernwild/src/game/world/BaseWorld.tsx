/** @jsxImportSource @jgengine/core/ui/jsx */
import type { ReactNode } from "@jgengine/core/ui/jsx";
import { BaseStructures } from "../../engine-local/basebuilding/BaseStructures.draw";
import type { WorldOverlayProps } from "@jgengine/core/game/playableGame";
import { OnboardingPointer } from "../../engine-local/onboarding/OnboardingPointer.draw";

import { baseBuilding, baseGhost, structureColor } from "../base";
import { Bodies } from "./Bodies";
import { HiveLair } from "./HiveLair";
import { Caves } from "./Caves";
import { Eggs } from "./Eggs";
import { KleptoNests } from "./KleptoNests";
import { WaterLife } from "./WaterLife";
import { MachineRuins } from "./MachineRuins";
import { Obelisks } from "./Obelisks";
import { StormSky } from "./StormSky";
import { SupplyDrops } from "./SupplyDrops";
import { WildEggs } from "./WildEggs";

/** What the game draws into the world: the survivor's base (pieces by tier colour, the build ghost), the obelisks, the caves, fallen survivors' bodies, supply crates, fertilized eggs and the Hivemind's lair. */
export function BaseWorld({ ctx }: WorldOverlayProps): ReactNode {
  return (
    <>
      <BaseStructures building={baseBuilding(ctx)} colorOf={structureColor} ghost={() => baseGhost(ctx)} />
      <Obelisks ctx={ctx} />
      <MachineRuins ctx={ctx} />
      <KleptoNests ctx={ctx} />
      <WaterLife ctx={ctx} />
      <StormSky ctx={ctx} />
      <Caves ctx={ctx} />
      <Bodies ctx={ctx} />
      <SupplyDrops ctx={ctx} />
      <WildEggs ctx={ctx} />
      <Eggs ctx={ctx} />
      <HiveLair ctx={ctx} />
      <OnboardingPointer ctx={ctx} />
    </>
  );
}
