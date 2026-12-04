/** @jsxImportSource @jgengine/core/ui/jsx */
import { useEffect } from "../jsx";
import { loadGameFonts } from "../fonts.view";
import { useRuneViewport } from "../rune/elements.view";
import { RuneLabel, RuneView } from "../rune/primitives.view";
import { Banner, Dial, FramedMeter, GameButton, GameSkinRoot, Pips, Plate, Readout, Stamp, Tab, Ticket } from "./parts.view";
import type { GameSkin } from "./skin";

const HEART = `<svg viewBox="0 0 24 24"><path fill="currentColor" d="M12 21s-7.5-4.6-9.6-9.2C.9 8.3 3 4.5 6.6 4.5c2.1 0 3.6 1.2 5.4 3.2 1.8-2 3.3-3.2 5.4-3.2 3.6 0 5.7 3.8 4.2 7.3C19.5 16.4 12 21 12 21z"/></svg>`;
const BOLT = `<svg viewBox="0 0 24 24"><path fill="currentColor" d="M13.5 2 4 13.5h6.5L9.5 22 20 9.5h-6.6z"/></svg>`;
const COIN = `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="currentColor"/><path fill="#00000055" d="M11 6h2v1.6c1.6.3 2.8 1.3 2.9 2.9h-2c-.1-.8-.8-1.3-1.9-1.3-1.2 0-1.9.5-1.9 1.2 0 .8.7 1.1 2.3 1.5 2.2.5 3.7 1.2 3.7 3.2 0 1.6-1.2 2.6-3.1 2.9V20h-2v-2c-1.9-.3-3.2-1.5-3.3-3.3h2c.1 1 .9 1.5 2.3 1.5 1.3 0 2-.5 2-1.3s-.6-1.1-2.4-1.5c-2-.5-3.6-1.1-3.6-3.2 0-1.5 1.1-2.6 3-2.9z"/></svg>`;

const FAMILIES: Record<string, string> = { bungee: "Bungee", "baloo-2": "Baloo 2", "saira-condensed": "Saira Condensed", "chakra-petch": "Chakra Petch" };

/** A warm small-town skin: enamel signage, cream ink, slanted buttons. */
export const PREVIEW_DINER_SKIN: GameSkin = {
  fonts: { display: "Bungee", body: "Baloo 2" },
  colors: {
    ink: "#fff4dc", inkDim: "#e6cfa6", face: "#24584f", edge: "#f3dfb0", lip: "#10261f",
    accent: "#ff4f7b", accentInk: "#fff6e8", button: "#e9573a", buttonInk: "#fff4dc",
    good: "#8fe07a", warn: "#ffc24a", bad: "#e8384f", track: "#0f2a24", paper: "#fff1c4", paperInk: "#3a2614",
  },
  cut: "chamfer", corner: 12, edge: 3, lip: 5, ends: "slant", labelTracking: 1.5,
  motion: { duration: 180, distance: 12, bounce: 0.2 },
};

/** A machined salvage skin: gunmetal plates, hazard amber, cut corners. */
export const PREVIEW_SALVAGE_SKIN: GameSkin = {
  fonts: { display: "Saira Condensed", body: "Chakra Petch" },
  colors: {
    ink: "#e9f3f1", inkDim: "#9db8b4", face: "#1c2a2d", edge: "#5d7f84", lip: "#0a1112",
    accent: "#ffb627", accentInk: "#1a1204", button: "#2e4a4f", buttonInk: "#e9f3f1",
    good: "#5ef08a", warn: "#ffb627", bad: "#ff5a48", track: "#0c1719", paper: "#d9e4dc", paperInk: "#1b2a2a",
  },
  cut: "chamfer", corner: 14, edge: 2, lip: 4, ends: "arrow", labelTracking: 2,
  motion: { duration: 140, distance: 10, bounce: 0 },
};

function Sheet({ skin, name }: { skin: GameSkin; name: string }) {
  const phone = useRuneViewport().width < 600;
  let hp = 62;
  return <GameSkinRoot skin={skin}>
    <RuneView anchor="fill" fill="#2d3b33" padding={phone ? 10 : 24} gap={14} scroll>
      <RuneLabel value={name} textStyle="title" size={phone ? 34 : 48} />
      <Banner text="Wave 3" sub="Drones over Main Street" />
      <RuneView layout={phone ? "stack" : "row"} gap={14} items="start">
        <Plate title="Town hall" width={phone ? 340 : 320}>
          <FramedMeter label="Attention" icon={HEART} value={() => hp} max={() => 100} color={f => (f < 0.3 ? skin.colors.bad : skin.colors.good)} segments={10} numbers width={260} />
          <FramedMeter label="Charge" icon={BOLT} value={() => 34} max={() => 50} color={skin.colors.warn} numbers width={260} />
          <RuneView layout="row" gap={10} items="center">
            <Dial value={() => 7} max={() => 12} color={skin.colors.accent} label="Wave" readout={(v, m) => `${v}/${m}`} />
            <Dial value={() => 41} max={() => 60} sweep={1} size={60} color={skin.colors.warn} label="Sec" />
            <Readout icon={COIN} iconColor={skin.colors.warn} value={() => 1250} label="Cash" format={n => `$${Math.round(n)}`} />
          </RuneView>
          <Pips count={5} filled={() => 3} />
        </Plate>
        <RuneView gap={10} width={phone ? 340 : 320}>
          <Tab text="Hire" />
          <Ticket stub={<RuneLabel value="$50" family={skin.fonts.display} size={20} />} run={() => { hp = Math.max(0, hp - 9); }}>
            <RuneLabel value="Barista" family={skin.fonts.display} size={16} />
            <RuneLabel value="Slows phones with espresso" family={skin.fonts.body} size={12} />
          </Ticket>
          <Ticket stub={<RuneLabel value="$90" family={skin.fonts.display} size={20} />} stamp={{ text: "Union" }} disabled>
            <RuneLabel value="Teacher" family={skin.fonts.display} size={16} />
            <RuneLabel value="Unlocks on Downtown Grid" family={skin.fonts.body} size={12} />
          </Ticket>
          <GameButton label="Open for business" tone="primary" size="lg" keyName="Space" />
          <RuneView layout="row" gap={8}>
            <GameButton label="Blackout" detail="Ready" keyName="Q" />
            <GameButton label="Locked" detail="Needs $200" disabled />
          </RuneView>
          <RuneView layout="row" gap={8} items="center">
            <GameButton label="Back" tone="quiet" size="sm" />
            <GameButton label="Sell" tone="danger" size="sm" />
            <Stamp text="Cleared" color={skin.colors.good} />
          </RuneView>
        </RuneView>
      </RuneView>
    </RuneView>
  </GameSkinRoot>;
}

/** Contact sheet for the Rune game UI kit: every part in a warm diner skin and a machined salvage skin. */
export function GameUiKitPreview({ skin = "diner" }: { skin?: "diner" | "salvage" }) {
  useEffect(() => {
    loadGameFonts(Object.keys(FAMILIES).map(id => ({ family: FAMILIES[id]!, src: `/fonts/${id}/${id}.woff2`, weight: 400 })));
  }, []);
  return skin === "diner" ? <Sheet skin={PREVIEW_DINER_SKIN} name="Diner skin" /> : <Sheet skin={PREVIEW_SALVAGE_SKIN} name="Salvage skin" />;
}
