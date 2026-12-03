import { createAccounts, type Accounts } from "@jgengine/cloudflare/accounts";
import { BackendClient } from "@jgengine/cloudflare/client";

import { backendUrl } from "../webEnv";

let current: { url: string; accounts: Accounts } | null = null;

function requireUrl(): string {
  const url = backendUrl();
  if (!url) throw new Error("LLMville has no backend URL yet");
  return url;
}

/** The signed-in account for this page, kept in localStorage across visits. */
export function accounts(): Accounts {
  const url = requireUrl();
  if (current?.url !== url) current = { url, accounts: createAccounts(url, { storageKey: "llmville.session" }) };
  return current.accounts;
}

/** A backend connection for one LLMville mount, signed in as the current account; whoever creates it closes it. */
export function createGameBackendClient(): BackendClient {
  const client = new BackendClient(requireUrl());
  const account = accounts();
  const signIn = () => void client.setAuth(() => account.getToken());
  signIn();
  const stop = account.onChange(signIn);
  const close = client.close.bind(client);
  client.close = () => {
    stop();
    close();
  };
  return client;
}

/** The account id (the player's external id) from the stored session, with no round-trip. */
export function readSessionSubject(): string | null {
  return backendUrl() ? accounts().session()?.accountId ?? null : null;
}
