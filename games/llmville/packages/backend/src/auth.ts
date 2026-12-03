import type { BackendDefinition } from "@jgengine/cloudflare/server";
import { BOT_JWT_APPLICATION_ID, botIssuer } from "./bots";

/** Bot tokens verify against the public key in `BOT_JWT_PUBLIC_JWK` (printed by scripts/generate-bot-jwt-keys.ts); unset means no bot can sign in. */
export const auth: NonNullable<BackendDefinition["auth"]> = {
  issuers: () => {
    const publicJwk = process.env["BOT_JWT_PUBLIC_JWK"];
    if (!publicJwk) return [];
    return [{ issuer: botIssuer(), audience: BOT_JWT_APPLICATION_ID, keys: [JSON.parse(publicJwk) as JsonWebKey] }];
  },
};
