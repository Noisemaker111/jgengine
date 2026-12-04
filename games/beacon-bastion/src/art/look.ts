import { creditsForLooks } from "@jgengine/assets/catalogs/looksCredits";
import { libraryFontPairing } from "@jgengine/assets/catalogs/fontLibrary";
import { gameFontStacks } from "@jgengine/core/ui/fonts.view";

/** The art direction's looks, named once: the sky, the grade and the type the credits list. */
export const LOOKS_USED = { hdri: ["partly-cloudy"], lut: ["sunny-postcard"], fonts: ["bungee", "baloo-2"] } as const;

/** Bungee for the diner's enamel signage and every number, Baloo 2 for the few sentences: registered with Rune in `game/ui/look.tsx`. */
export const DND_FONTS = libraryFontPairing("bungee", "baloo-2");

/** The same pairing as CSS stacks for the site preview card. */
export const BEACON_FONTS = gameFontStacks(DND_FONTS);

export const lookCredits = (): ReturnType<typeof creditsForLooks> => creditsForLooks(LOOKS_USED);
