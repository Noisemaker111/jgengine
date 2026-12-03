import { AUTH_PATH } from "./protocol";

export type Session = { token: string; accountId: string; isAnonymous: boolean; email?: string; name?: string; expiresAt: number };

type TokenStorage = { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void };

const REFRESH_BEFORE_MS = 7 * 24 * 3600 * 1000;

/**
 * Engine accounts from the browser: guest, email and password, sign-out, and a stored session that
 * refreshes itself a week before it expires. Hand `getToken` to `BackendClient.setAuth`.
 */
export function createAccounts(backendUrl: string, options: { storageKey?: string; storage?: TokenStorage | null; fetch?: typeof fetch } = {}) {
  const base = backendUrl.replace(/\/+$/, "");
  const key = options.storageKey ?? "jgengine.session";
  const storage = options.storage === undefined ? (typeof localStorage === "undefined" ? null : localStorage) : options.storage;
  const request = options.fetch ?? fetch;
  const listeners = new Set<(session: Session | null) => void>();
  let session: Session | null = null;
  try {
    const stored = storage?.getItem(key);
    session = stored ? (JSON.parse(stored) as Session) : null;
  } catch {
    session = null;
  }
  if (session && session.expiresAt <= Date.now()) session = null;

  const save = (next: Session | null) => {
    session = next;
    if (next) storage?.setItem(key, JSON.stringify(next));
    else storage?.removeItem(key);
    for (const listener of listeners) listener(next);
  };

  async function post(path: string, body: unknown, token: string | null): Promise<unknown> {
    const response = await request(`${base}${AUTH_PATH}/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body ?? {}),
    });
    const payload = (await response.json().catch(() => ({}))) as { errorMessage?: string; error?: string };
    if (!response.ok) throw new Error(payload.errorMessage ?? payload.error ?? `Sign-in failed (${response.status})`);
    return payload;
  }

  return {
    session: () => session,
    onChange(listener: (session: Session | null) => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    /** The current token, refreshed first when it is close to expiring; null when signed out. */
    async getToken(): Promise<string | null> {
      if (!session) return null;
      if (session.expiresAt - Date.now() > REFRESH_BEFORE_MS) return session.token;
      try {
        save((await post("refresh", {}, session.token)) as Session);
      } catch {
        save(null);
      }
      return session?.token ?? null;
    },
    async signInAsGuest(name?: string): Promise<Session> {
      save((await post("guest", name ? { name } : {}, null)) as Session);
      return session!;
    },
    /** Signs up; a signed-in guest keeps their account and progress. */
    async signUp(args: { email: string; password: string; name?: string }): Promise<Session> {
      save((await post("sign-up", args, session?.token ?? null)) as Session);
      return session!;
    },
    async signIn(args: { email: string; password: string }): Promise<Session> {
      save((await post("sign-in", args, null)) as Session);
      return session!;
    },
    async signOut(): Promise<void> {
      const token = session?.token ?? null;
      save(null);
      if (token) await post("sign-out", {}, token).catch(() => undefined);
    },
  };
}

export type Accounts = ReturnType<typeof createAccounts>;
