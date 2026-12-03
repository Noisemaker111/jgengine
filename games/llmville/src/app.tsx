/** @jsxImportSource @jgengine/core/ui/jsx */
import type { BackendClient } from "@jgengine/cloudflare/client";
import { BackendProvider } from "@jgengine/cloudflare/react";
import { useEffect, useInsertionEffect, useMemo, useState, type ReactNode } from "@jgengine/core/ui/jsx";
import { loadGameFonts } from "@jgengine/core/ui/fonts.view";

import { GAME_FONTS } from "./art/fonts/fonts";
import { AuthProvider } from "./auth";
import { createGameBackendClient } from "./auth/backendClient";
import { Muted, Page } from "./ui/kit";
import { Screens } from "./screens/screens";
import { backendUrl, resolveBackend } from "./webEnv";

/** The backend and the signed-in account, for everything LLMville mounts: its screens, or a world on its own. */
export function LlmvilleBackend({ client, children }: { client: BackendClient; children: ReactNode }) {
  useInsertionEffect(() => {
    loadGameFonts(GAME_FONTS);
  }, []);
  return (
    <BackendProvider client={client}>
      <AuthProvider>{children}</AuthProvider>
    </BackendProvider>
  );
}

function ConnectedApp() {
  const client = useMemo(createGameBackendClient, []);
  useEffect(() => () => void client.close(), [client]);
  return (
    <LlmvilleBackend client={client}>
      <Screens />
    </LlmvilleBackend>
  );
}

/** All of LLMville: its backend, and whichever screen the installed address is on. */
export function LlmvilleApp() {
  const [url, setUrl] = useState(backendUrl());
  useEffect(() => {
    if (url === undefined) void resolveBackend().then(setUrl);
  }, [url]);
  if (url === undefined) return null;
  if (url === null) {
    return <Page maxWidth={448}><Muted size={14}>This preview has no LLMville backend, so accounts and the shared world are unavailable.</Muted></Page>;
  }
  return <ConnectedApp />;
}
