/** @jsxImportSource @jgengine/core/ui/jsx */
import { useCallback, useMemo, useState } from "@jgengine/core/ui/jsx";

import { generatorVariants, type GeneratorDefinition, type GeneratorVariant } from "@jgengine/core/generator/generator";
import { getGeneratorPreview } from "@jgengine/core/generator/generatorPreview.view";
import { generatorVariantText } from "@jgengine/core/generator/generatorText";
import { RuneAction, RuneLabel, RuneView } from "@jgengine/core/ui/rune/primitives.view";
import { useDebouncedCommit } from "@jgengine/core/ui/useDebouncedCommit.view";
import { registerAllSceneKindRenderers } from "@jgengine/core/scene/allSceneKindRenderers.draw";

import type { EditorHostApi } from "./session";
import { InspectorRange } from "./shell/inspectorRange";
import { EditorRuneButton, editorRuneTheme } from "./shell/runeChrome";
import { VariantThumbnails } from "./shell/variantThumbnails.draw";

registerAllSceneKindRenderers();

const VARIANT_COUNT = 20;

/**
 * The variant grid under a generator's params: twenty seeded variants around the object's current
 * look. Pick writes a variant onto the object, keep pins it at the front of the grid, place copies
 * the object beside itself with that variant, and reroll lays out a new set. Every action goes
 * through the same RPC verbs agents use (`apply_variant`, `place_variant`).
 * @internal
 */
export function GeneratorVariants({
  api,
  id,
  definition,
  meta,
  placeOffset,
  accent,
}: {
  api: EditorHostApi;
  id: string;
  definition: GeneratorDefinition;
  meta: Record<string, unknown> | undefined;
  /** How far `place` moves the copy along +x, in metres. */
  placeOffset: number;
  accent?: string | undefined;
}) {
  const [explore, setExplore] = useState(0.35);
  const exploration = useDebouncedCommit(explore, setExplore);
  const [roll, setRoll] = useState(0);
  const [kept, setKept] = useState<Record<string, unknown>[]>([]);
  const [error, setError] = useState<string | null>(null);
  const variants = useMemo(
    () => generatorVariants(definition, meta, { count: VARIANT_COUNT, explore, seed: `roll-${roll}`, keep: kept }),
    [definition, meta, explore, roll, kept],
  );
  const current = Math.min(kept.length, variants.length - 1);
  const preview = getGeneratorPreview(definition.output);
  const [thumbnails, setThumbnails] = useState<{ variants: readonly GeneratorVariant[]; images: readonly string[] | null } | null>(null);
  const onThumbnails = useCallback((images: readonly string[] | null) => setThumbnails({ variants, images }), [variants]);
  const report = (response: { ok: boolean; error?: string }) => setError(response.ok ? null : (response.error ?? "failed"));
  const pick = (variant: GeneratorVariant) => report(api.handle({ method: "apply_variant", id, meta: variant.meta }));
  const place = (variant: GeneratorVariant) => report(api.handle({ method: "place_variant", id, meta: variant.meta, dx: placeOffset }));
  const toggleKeep = (variant: GeneratorVariant) =>
    setKept((list) =>
      variant.index < list.length ? list.filter((_, index) => index !== variant.index) : [...list, variant.meta].slice(-VARIANT_COUNT + 1),
    );
  const { ink, muted, green, rose } = editorRuneTheme.colors;
  return <RuneView gap={7}>
    <InspectorRange label="Explore" value={exploration.value} min={0} max={1} step={0.05}
      onChange={exploration.onInput} onCommit={exploration.flush} />
    <RuneView layout="row" items="center" gap={4}>
      <RuneLabel value="Choose a tile to apply it." size={10} color={muted} grow={1} />
      <EditorRuneButton label="Reroll" accessibleLabel="Lay out a new set of variants"
        size={10} height={26} minWidth={46} run={() => setRoll(value => value + 1)} />
    </RuneView>
    {preview === undefined ? null : <VariantThumbnails definition={definition} variants={variants} preview={preview} onReady={onThumbnails} />}
    {thumbnails?.variants === variants && thumbnails.images === null ?
      <RuneLabel value="3D previews are unavailable. You can still apply or place variants." size={10} color={muted} /> : null}
    <RuneView layout="grid" columns={4} gap={4}>
      {variants.map(variant => {
        const image = thumbnails?.variants === variants ? thumbnails.images?.[variant.index] : undefined;
        const isKept = variant.index < kept.length;
        const title = `Variant ${variant.index} · seed ${variant.seed}`;
        return <RuneView key={variant.index} minWidth={0} gap={1}>
          <RuneAction label={`Apply ${title}`} tooltip={title} pressed={variant.index === current}
            {...(image === undefined ? {} : { image, fit: "contain" })} maxWidth={128} height={62} clip radius={5} justify="end"
            border={{ width: 1, color: variant.index === current ? accent ?? green : "#ffffff14" }}
            fill="#1c2127" hover="#252c36" run={() => pick(variant)}>
            {preview === undefined ? (generatorVariantText(definition, variant) ?? []).slice(0, 3).map((text, row) =>
              <RuneLabel key={row} value={text} size={8} color={ink} />) : null}
            <RuneLabel value={`${isKept ? "◆ " : ""}${variant.index}`} align="center" size={9} color={ink} fill="#00000099" />
          </RuneAction>
          <EditorRuneButton label={isKept ? "Unkeep" : "Keep"} size={9} height={21} active={isKept}
            accessibleLabel={`${isKept ? "Unkeep" : "Keep"} variant ${variant.index}`} run={() => toggleKeep(variant)} />
          <EditorRuneButton label="Place" size={9} height={21} accessibleLabel={`Place variant ${variant.index}`} run={() => place(variant)} />
        </RuneView>;
      })}
    </RuneView>
    {error === null ? null : <RuneLabel value={error} role="alert" size={11} color={rose} />}
  </RuneView>;
}
