import { parseValue } from "./values";

/** Frames on `/_jg/sync`, JSON text both ways (non-finite numbers tagged, see `stringifyValue`). */

export type CallKind = "query" | "mutation" | "action";

export type ClientFrame =
  | { t: "auth"; token: string | null }
  | { t: "sub"; id: number; name: string; args: unknown }
  | { t: "unsub"; id: number }
  | { t: "call"; id: number; kind: CallKind; name: string; args: unknown }
  | { t: "ping" };

export type ErrorPayload = { message: string; data?: unknown };

export type ServerFrame =
  | { t: "auth"; ok: boolean; subject: string | null }
  | { t: "value"; id: number; value: unknown }
  | { t: "value"; id: number; error: ErrorPayload }
  | { t: "result"; id: number; value: unknown }
  | { t: "result"; id: number; error: ErrorPayload }
  | { t: "pong" };

export const SYNC_PATH = "/_jg/sync";
export const AUTH_PATH = "/_jg/auth";
export const DEPLOYMENT_PATH = "/_jg/deployment";

export function parseClientFrame(text: string): ClientFrame | null {
  try {
    const frame = parseValue<ClientFrame>(text);
    if (typeof frame !== "object" || frame === null || typeof frame.t !== "string") return null;
    return frame;
  } catch {
    return null;
  }
}
