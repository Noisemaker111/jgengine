/** @jsxImportSource @jgengine/core/ui/jsx */
import {
  getTriggerAction,
  listTriggerActions,
  readFlatTrigger,
  TRIGGER_ACTION_KEY,
  TRIGGER_LIST_KEY,
  TRIGGER_ON_KEY,
  TRIGGER_RADIUS_KEY,
  type TriggerEvent,
  type TriggerSourceKind,
} from "@jgengine/core/scene/authoredTriggers";
import { defaultParamMeta, parseParams } from "@jgengine/core/generator/paramSchema";

import { SchemaInspector, type MetaPatch } from "./SchemaInspector";
import { RuneLabel, RuneView } from "@jgengine/core/ui/rune/primitives.view";
import { EditorRuneButton } from "./shell/runeChrome";
import { RuneNumberField, RuneSelectField } from "./shell/runeFields";

const EVENTS: readonly { value: TriggerEvent | ""; label: string }[] = [
  { value: "", label: "— none —" },
  { value: "enter", label: "On enter" },
  { value: "exit", label: "On exit" },
  { value: "interact", label: "On interact" },
];

/**
 * Inspector block for the authored-trigger vocabulary (`on` / `action` + action params).
 * Renders only when the game has registered at least one action for this target; params come from
 * the declared action's ParamSchema via SchemaInspector.
 * @internal
 */
export function TriggerInspector({
  target,
  meta,
  onMeta,
}: {
  target: TriggerSourceKind;
  meta: Record<string, unknown> | undefined;
  onMeta: MetaPatch;
}) {
  const actions = listTriggerActions(target);
  if (actions.length === 0) return null;

  const flat = readFlatTrigger(meta);
  const multi = Array.isArray(meta?.[TRIGGER_LIST_KEY]);
  const actionDef = flat.action.length > 0 ? getTriggerAction(flat.action) : undefined;
  const allowedEvents = actionDef?.events;
  const eventOptions = EVENTS.filter(
    (entry) => entry.value === "" || allowedEvents === undefined || allowedEvents.includes(entry.value as TriggerEvent),
  );

  const writeTrigger = (on: TriggerEvent | "", action: string) => {
    if (on === "" || action.length === 0) {
      onMeta({ [TRIGGER_ON_KEY]: "", [TRIGGER_ACTION_KEY]: "", [TRIGGER_LIST_KEY]: [] }, "trigger:clear");
      return;
    }
    const patch: Record<string, unknown> = {
      [TRIGGER_ON_KEY]: on,
      [TRIGGER_ACTION_KEY]: action,
      [TRIGGER_LIST_KEY]: [],
    };
    const definition = getTriggerAction(action);
    if (definition !== undefined) {
      const defaults = defaultParamMeta(definition.schema);
      for (const [key, value] of Object.entries(defaults)) {
        if (meta?.[key] === undefined) patch[key] = value;
      }
    }
    onMeta(patch, "trigger:set");
  };

  const onParamMeta: MetaPatch = (patch, coalesce) => {
    onMeta({ ...(meta ?? {}), ...patch }, coalesce);
  };

  return (
    <RuneView gap={6} padding={8} radius={7} fill="#53401835" border={{ width: 1, color: "#fbbf2426" }}>
      <RuneLabel value="Behavior trigger" size={11} weight={650} color="#fcd34d" />
      {multi ? (
        <>
          <RuneLabel value="Multi-trigger list on this object — edit via document JSON or RPC. Clear the list to use the simple editor." size={10} color="#a3a3a3" />
          <EditorRuneButton label="Clear multi-list" variant="button" run={() => onMeta({ [TRIGGER_LIST_KEY]: [] }, "trigger:unlist")} />
        </>
      ) : (
        <>
          <RuneSelectField label="On" value={flat.on} options={eventOptions} onChange={(next) => {
            const on = next as TriggerEvent | "";
            writeTrigger(on, on === "" ? "" : flat.action || actions[0]?.id || "");
          }} />
          <RuneSelectField label="Action" value={flat.action} disabled={flat.on === ""}
            options={[{ value: "", label: "— choose —" }, ...actions.map(action => ({ value: action.id, label: action.label }))]}
            onChange={(action) => writeTrigger(flat.on === "" ? "enter" : flat.on, action)} />
          {target === "marker" && flat.on !== "" ? (
            <RuneNumberField label="Trigger radius" step={0.5} min={0}
              value={typeof meta?.[TRIGGER_RADIUS_KEY] === "number" ? meta[TRIGGER_RADIUS_KEY] as number : typeof meta?.["radius"] === "number" ? meta["radius"] : 2.5}
              onCommit={value => onParamMeta({ [TRIGGER_RADIUS_KEY]: Math.max(0, value) }, "trigger:radius")} />
          ) : null}
          {actionDef !== undefined && actionDef.schema.fields.some((field) => field.type !== "action") ? (
            <SchemaInspector
              schema={actionDef.schema}
              label={`${actionDef.label} params`}
              accent="#fbbf24"
              meta={meta}
              onMeta={onParamMeta}
              note={flat.on === "" ? undefined : `${flat.on} → ${actionDef.id} (${Object.keys(parseParams(actionDef.schema, meta)).length} params)`}
            />
          ) : null}
        </>
      )}
    </RuneView>
  );
}
