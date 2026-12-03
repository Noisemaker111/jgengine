/** @jsxImportSource @jgengine/core/ui/jsx */
import { useMemo, useState } from "@jgengine/core/ui/jsx";

import type { EditorCatalogDefinition, EditorSession } from "@jgengine/core/editor/index";
import { findEditorCatalog, findEditorCatalogEntry } from "@jgengine/core/editor/index";
import { parseParams, type ParamField, type ParamSchema } from "@jgengine/core/generator/paramSchema";
import { RuneAction, RuneField, RuneGlyph, RuneLabel, RuneView } from "@jgengine/core/ui/rune/primitives.view";

import { SchemaInspector } from "./SchemaInspector";
import { EditorRuneButton, editorRuneTheme } from "./shell/runeChrome";
import { RuneBooleanField, RuneSelectField } from "./shell/runeFields";
import { useStoreSelector } from "./useStoreSelector";

function slugifyEntryId(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/** The field types the document schema editor can author. */
const FIELD_TYPES: readonly ParamField["type"][] = [
  "range",
  "number",
  "bool",
  "select",
  "color",
  "text",
  "seed",
  "weightedList",
  "curve",
  "gradient",
  "action",
];
const FIELD_TYPE_OPTIONS = FIELD_TYPES.map(value => ({ value }));

/**
 * Rebuilds a valid {@link ParamField} for a new `type`, preserving `key`/`label` and reusing prior
 * numeric bounds/default where the target type still carries them. Every type gets a schema-valid
 * default so `parseParams` (which drives the reclamp on `setCatalogSchema`) always has a value to read.
 */
function coerceField(prev: ParamField, type: ParamField["type"]): ParamField {
  const key = prev.key;
  const label = prev.label;
  const prevNumber = "default" in prev && typeof prev.default === "number" ? prev.default : 0;
  const prevMin = "min" in prev && typeof prev.min === "number" ? prev.min : undefined;
  const prevMax = "max" in prev && typeof prev.max === "number" ? prev.max : undefined;
  const prevString = "default" in prev && typeof prev.default === "string" ? prev.default : "";
  switch (type) {
    case "range":
      return { key, label, type: "range", min: prevMin ?? 0, max: prevMax ?? 10, default: prevNumber };
    case "number":
      return { key, label, type: "number", default: prevNumber, ...(prevMin === undefined ? {} : { min: prevMin }), ...(prevMax === undefined ? {} : { max: prevMax }) };
    case "bool":
      return { key, label, type: "bool", default: false };
    case "select":
      return { key, label, type: "select", options: [], default: prevString };
    case "color":
      return { key, label, type: "color", default: prevString || "#888888" };
    case "text":
      return { key, label, type: "text", default: prevString };
    case "seed":
      return { key, label, type: "seed", default: prevString };
    case "weightedList":
      return { key, label, type: "weightedList", default: [] };
    case "curve":
      return { key, label, type: "curve", default: [{ x: 0, y: 0 }, { x: 1, y: 1 }] };
    case "gradient":
      return { key, label, type: "gradient", default: [{ at: 0, color: "#000000" }, { at: 1, color: "#ffffff" }] };
    case "action":
      return { key, label, type: "action", action: "randomize" };
  }
}

const { colors } = editorRuneTheme;
const card = { padding: 6, gap: 4, radius: 6, fill: colors.bar, border: { width: 1, color: colors.line } };
const fieldStyle = { height: 26, size: 11, padding: [0, 5, 0, 5], radius: 5, variant: "button" } as const;
const rowField = { ...fieldStyle, grow: 1, shrink: true, minWidth: 0 } as const;

function SchemaNumber({ label, value, onChange }: { label: string; value: number | undefined; onChange: (value: number | undefined) => void }) {
  const [draft, setDraft] = useState<string | undefined>(undefined);
  return <RuneView grow={1} shrink minWidth={0} gap={2}>
    <RuneLabel value={label} size={10} color={colors.muted} />
    <RuneField {...fieldStyle} minHeight={fieldStyle.height} label={label} value={draft ?? (value === undefined ? "" : String(value))}
      onChange={next => {
        setDraft(next);
        if (next === "") onChange(undefined);
        else if (next.trim() !== "" && Number.isFinite(Number(next))) onChange(Number(next));
      }}
      onSubmit={() => setDraft(undefined)} onFieldLeave={() => setDraft(undefined)} />
  </RuneView>;
}

/**
 * Gameplay data catalogs panel — lists merged (game-exported + document-authored) catalogs, lets an
 * author create a brand-new document catalog, author its schema fields, and edit rows via
 * SchemaInspector. Row values and (for document catalogs) the schema itself persist on
 * `document.catalogs` and undo with the same coalesce keys as meta patches.
 * @internal — mounted by `EditorChrome` as a left-aside tab.
 */
export function CatalogsPanel({
  session,
  definitions,
}: {
  session: EditorSession;
  definitions: readonly EditorCatalogDefinition[];
}) {
  const document = useStoreSelector(session, (state) => state.document);
  const [catalogId, setCatalogId] = useState(definitions[0]?.id ?? "");
  const [entryId, setEntryId] = useState(definitions[0]?.entries[0]?.id ?? "");
  const [newRowId, setNewRowId] = useState("");
  const [newCatalogId, setNewCatalogId] = useState("");
  const [newCatalogLabel, setNewCatalogLabel] = useState("");
  const [selectingCatalog, setSelectingCatalog] = useState(false);

  const definition = useMemo(
    () => definitions.find((catalog) => catalog.id === catalogId) ?? definitions[0],
    [definitions, catalogId],
  );

  const addCatalog = (rawId = newCatalogId, rawLabel = newCatalogLabel) => {
    const id = slugifyEntryId(rawId);
    if (id.length === 0) return;
    const label = rawLabel.trim();
    session.dispatch({
      type: "addCatalog",
      id,
      ...(label.length === 0 ? {} : { label }),
      schema: { fields: [] },
    });
    setNewCatalogId("");
    setNewCatalogLabel("");
    setCatalogId(id);
    setEntryId("");
    setSelectingCatalog(false);
  };

  const newCatalogForm = (
    <RuneView {...card}>
      <RuneLabel value="NEW CATALOG" size={10} weight={600} tracking={1} color={colors.muted} />
      <RuneField {...fieldStyle} label="Catalog ID" placeholder="catalog id (e.g. towers)" value={newCatalogId}
        onChange={setNewCatalogId} onSubmit={id => addCatalog(id)} />
      <RuneView layout="row" items="center" gap={4}>
        <RuneField {...rowField} label="Catalog label" placeholder="label (optional)" value={newCatalogLabel}
          onChange={setNewCatalogLabel} onSubmit={label => addCatalog(newCatalogId, label)} />
        <EditorRuneButton label="+ New catalog" variant="button" height={26} size={11} padding={[0, 6, 0, 6]}
          disabled={slugifyEntryId(newCatalogId).length === 0} run={() => addCatalog()} />
      </RuneView>
    </RuneView>
  );

  if (definitions.length === 0) {
    return (
      <RuneView scroll grow={1} minHeight={0} shrink clip padding={8} gap={8}>
        <RuneLabel value="No gameplay catalogs yet. Create one below, or export `editorCatalogs` from the game (ParamSchema + default entries)."
          size={10} color={colors.muted} />
        {newCatalogForm}
      </RuneView>
    );
  }

  const activeDefinition = definition ?? definitions[0]!;
  const data = findEditorCatalog(document, activeDefinition.id);
  const entries = data?.entries ?? activeDefinition.entries;
  const activeEntryId = entries.some((entry) => entry.id === entryId) ? entryId : entries[0]?.id ?? "";
  const entry = findEditorCatalogEntry(document, activeDefinition.id, activeEntryId);
  // A document-authored catalog carries its own schema — only those are schema-editable here.
  // Game-exported catalogs keep their schema in code and stay read-only.
  const documentSchema = data?.schema;

  const addRow = (rawId: string) => {
    const id = slugifyEntryId(rawId);
    if (id.length === 0) return;
    // Seed the new row from the schema defaults so it is immediately editable and schema-valid.
    const meta = parseParams(activeDefinition.schema, undefined) as Record<string, unknown>;
    session.dispatch({ type: "addCatalogEntry", catalogId: activeDefinition.id, entry: { id, meta } });
    setNewRowId("");
    setEntryId(id);
  };

  const removeRow = (id: string) => {
    session.dispatch({ type: "removeCatalogEntry", catalogId: activeDefinition.id, entryId: id });
    if (entryId === id) setEntryId("");
  };

  // Rebuilds the whole `fields` array and dispatches ONE setCatalogSchema; the reducer reclamps every
  // row so the row list + SchemaInspector re-render against clamped values.
  const commitFields = (fields: ParamField[]) => {
    if (documentSchema === undefined) return;
    const schema: ParamSchema = { fields, ...(documentSchema.groups === undefined ? {} : { groups: documentSchema.groups }) };
    session.dispatch({ type: "setCatalogSchema", id: activeDefinition.id, schema });
  };

  const schemaFields = documentSchema?.fields ?? [];

  const patchField = (index: number, next: ParamField) => {
    commitFields(schemaFields.map((field, i) => (i === index ? next : field)));
  };

  const addField = () => {
    let key = "field";
    let n = 2;
    const taken = new Set(schemaFields.map((field) => field.key));
    while (taken.has(key)) {
      key = `field_${n}`;
      n += 1;
    }
    commitFields([...schemaFields, { key, type: "number", default: 0 }]);
  };

  const removeField = (index: number) => {
    commitFields(schemaFields.filter((_, i) => i !== index));
  };

  return (
    <RuneView scroll grow={1} minHeight={0} shrink clip padding={8} gap={8}>
      {newCatalogForm}
      <RuneView layout="row" items="center" gap={4}>
        <RuneLabel value="Catalog" size={10} color={colors.muted} />
        <RuneAction variant="button" label={`Catalog: ${activeDefinition.label}`} pressed={selectingCatalog}
          layout="row" items="center" grow={1} shrink minWidth={0} height={28} radius={5} padding={[0, 6, 0, 6]} gap={4}
          run={() => setSelectingCatalog(!selectingCatalog)}>
          <RuneLabel value={activeDefinition.label} size={11} color={colors.ink} grow={1} shrink minWidth={0} height={15} clip />
          <RuneGlyph artwork={`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 12 12"><path d="${selectingCatalog ? "M2 8l4-4 4 4" : "M2 4l4 4 4-4"}" fill="none" stroke="${colors.subtle}"/></svg>`}
            size={10} shrink={false} />
        </RuneAction>
        {documentSchema === undefined ? null : (
          <EditorRuneButton label="×" color={colors.rose} accessibleLabel={`Remove catalog ${activeDefinition.id}`}
            tooltip={`Remove catalog ${activeDefinition.id}`} height={28}
            run={() => {
              session.dispatch({ type: "removeCatalog", id: activeDefinition.id });
              setCatalogId("");
              setEntryId("");
              setSelectingCatalog(false);
            }} />
        )}
      </RuneView>
      {selectingCatalog ? <RuneView gap={2}>
        {definitions.map(catalog => (
          <RuneAction key={catalog.id} variant="button" label={catalog.label} pressed={catalog.id === activeDefinition.id}
            height={26} radius={5} justify="center" padding={[0, 6, 0, 6]}
            run={() => {
              setCatalogId(catalog.id);
              setEntryId(catalog.entries[0]?.id ?? "");
              setSelectingCatalog(false);
            }}>
            <RuneLabel value={catalog.label} size={11} color={catalog.id === activeDefinition.id ? colors.cyan : colors.ink} height={15} clip />
          </RuneAction>
        ))}
      </RuneView> : null}
      {documentSchema === undefined ? null : (
        <RuneView key={activeDefinition.id} {...card}>
          <RuneLabel value="SCHEMA FIELDS" size={10} weight={600} tracking={1} color={colors.muted} />
          {schemaFields.map((field, index) => {
            const numberDefault = "default" in field && typeof field.default === "number" ? field.default : undefined;
            return (
              <RuneView key={index} gap={3} padding={4} radius={5} fill={colors.strip}>
                <RuneView layout="row" items="center" gap={4}>
                  <RuneField {...rowField} label={`Key for field ${index + 1}`} placeholder="key" value={field.key}
                    onChange={(key) => patchField(index, { ...field, key })} />
                  <EditorRuneButton label="×" color={colors.rose} accessibleLabel={`Remove field ${field.key}`} tooltip={`Remove field ${field.key}`}
                    height={26} run={() => removeField(index)} />
                </RuneView>
                <RuneSelectField label="Type" value={field.type} options={FIELD_TYPE_OPTIONS}
                  onChange={(type) => patchField(index, coerceField(field, type as ParamField["type"]))} />
                {numberDefault !== undefined ? (
                  <RuneView layout="row" items="center" gap={4}>
                    <SchemaNumber label="Default" value={numberDefault}
                      onChange={(value) => patchField(index, { ...field, default: value ?? 0 } as ParamField)} />
                    {field.type !== "range" && field.type !== "number" ? null : (["min", "max"] as const).map((bound) => (
                      <SchemaNumber key={bound} label={bound === "min" ? "Min" : "Max"} value={field[bound]} onChange={(value) => {
                        const next = { ...field } as Record<string, unknown>;
                        if (value === undefined) delete next[bound];
                        else next[bound] = value;
                        patchField(index, next as unknown as ParamField);
                      }} />
                    ))}
                  </RuneView>
                ) : field.type === "bool" ? (
                  <RuneBooleanField label="Default" value={field.default}
                    onChange={(value) => patchField(index, { ...field, default: value })} />
                ) : "default" in field && typeof field.default === "string" ? (
                  <RuneView layout="row" items="center" gap={4}>
                    <RuneLabel value="Default" size={10} color={colors.muted} />
                    <RuneField {...rowField} label="Default" value={field.default}
                      onChange={(value) => patchField(index, { ...field, default: value })} />
                  </RuneView>
                ) : null}
              </RuneView>
            );
          })}
          <EditorRuneButton label="+ Field" variant="button" height={26} size={11} run={addField} />
        </RuneView>
      )}
      {entries.length === 0 ? null : (
        <RuneView scroll={entries.length > 5} height={Math.min(5, entries.length) * 28} gap={2} label="Catalog rows">
          {entries.map((row) => {
            const selected = row.id === activeEntryId;
            return (
              <RuneView key={row.id} layout="row" items="center" radius={5} height={26}
                border={{ width: 1, color: selected ? "#fbbf244d" : colors.line }} fill={selected ? "#533a16" : colors.bar}>
                <RuneAction variant="ghost" label={row.label ?? row.id} pressed={selected}
                  layout="row" items="center" justify="between" grow={1} minWidth={0} shrink clip height={26}
                  padding={[0, 5, 0, 5]} gap={5} run={() => setEntryId(row.id)}>
                  <RuneLabel value={row.label ?? row.id} color={selected ? colors.amber : colors.ink} size={11} grow={1} minWidth={0} shrink height={15} clip />
                  {row.label === undefined || row.label === row.id ? null : (
                    <RuneLabel value={row.id} color={colors.subtle} size={9} maxWidth={58} height={13} clip />
                  )}
                </RuneAction>
                <EditorRuneButton label="×" color={colors.rose} accessibleLabel={`Remove ${row.id}`}
                  tooltip={`Remove ${row.id}`} height={24} run={() => removeRow(row.id)} />
              </RuneView>
            );
          })}
        </RuneView>
      )}
      <RuneView layout="row" items="center" gap={4}>
        <RuneField {...rowField} label="New row ID" placeholder="new row id (e.g. goblin)"
          value={newRowId} onChange={setNewRowId} onSubmit={addRow} />
        <EditorRuneButton label="+ Row" variant="button" height={26} size={11} padding={[0, 6, 0, 6]}
          disabled={slugifyEntryId(newRowId).length === 0} run={() => addRow(newRowId)} />
      </RuneView>
      {entry !== undefined ? (
        <SchemaInspector
          schema={activeDefinition.schema}
          label={entry.label ?? entry.id}
          accent="#fbbf24"
          meta={entry.meta}
          onMeta={(patch, coalesce) => {
            session.dispatch(
              {
                type: "setCatalogEntry",
                catalogId: activeDefinition.id,
                entryId: entry.id,
                patch: { meta: { ...entry.meta, ...patch } },
              },
              { coalesce: `catalog:${activeDefinition.id}:${entry.id}:${coalesce}` },
            );
          }}
        />
      ) : null}
    </RuneView>
  );
}
