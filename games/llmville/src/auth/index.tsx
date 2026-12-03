/** @jsxImportSource @jgengine/core/ui/jsx */
import { api } from "@llmville/backend/src/api";
import type { Session } from "@jgengine/cloudflare/accounts";
import { useBackendAuth, useMutation, useQuery } from "@jgengine/cloudflare/react";
import type { FunctionReturnType } from "@jgengine/cloudflare/server";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "@jgengine/core/ui/jsx";
import type { FormEvent } from "@jgengine/core/ui/jsx/dom.view";
import type { ReactNode } from "@jgengine/core/ui/jsx";

import { accounts, readSessionSubject } from "./backendClient";
import { deriveUsernameFromEmail } from "./authCredentials";

interface AuthUser {
  id: string;
  email?: string | undefined;
  name?: string | undefined;
  isAnonymous: boolean;
}
type Profile = NonNullable<FunctionReturnType<typeof api.user.getCurrentUser>>;

function userOf(session: Session | null): AuthUser | null {
  if (!session) return null;
  return { id: session.accountId, email: session.email, name: session.name, isAnonymous: session.isAnonymous };
}

function failure(error: unknown, fallback: string): { error: { message: string } } {
  return { error: { message: error instanceof Error && error.message ? error.message : fallback } };
}

interface AuthContextType {
  /** The account from the stored session; known on the first render of a remembered login. */
  user: AuthUser | null;
  /** Never true: the session is read from storage, not fetched. Kept for screens that wait on it. */
  isLoading: boolean;
  /** An account is signed in on this page. */
  isAuthenticated: boolean;
  /** The backend accepted the account's token: the signal for the menu and any gameplay query. */
  isBackendAuthenticated: boolean;
  /** True while the backend is still checking the token. */
  isBackendAuthLoading: boolean;
  /** The signed-in account is a guest. */
  isAnonymous: boolean;
  login: (email: string, password: string) => Promise<{ error?: { message: string } }>;
  register: (email: string, password: string) => Promise<{ error?: { message: string } }>;
  signInAsGuest: () => Promise<{ error?: { message: string } }>;
  logout: () => Promise<void>;
  /** The player's profile row in the world. */
  profile: Profile | null;
}

const AuthContext = createContext<AuthContextType | null>(null);

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(() => accounts().session());
  useEffect(() => accounts().onChange(setSession), []);
  const user = userOf(session);

  const { isAuthenticated: backendAuthenticated, isLoading: backendAuthLoading } = useBackendAuth();
  const createOrUpdateUser = useMutation(api.user.createOrUpdate);

  const syncedUserRef = useRef<string | null>(null);
  useEffect(() => {
    if (!user) {
      syncedUserRef.current = null;
      return;
    }
    if (!backendAuthenticated || syncedUserRef.current === user.id) return;
    syncedUserRef.current = user.id;
    const email = user.isAnonymous ? undefined : user.email;
    const preferredUsername = email ? deriveUsernameFromEmail(email) : undefined;
    const profile = user.isAnonymous
      ? { displayName: "Guest" }
      : {
          displayName: preferredUsername ?? user.name ?? "Lab Builder",
          ...(email === undefined ? {} : { email }),
          ...(preferredUsername === undefined ? {} : { username: preferredUsername }),
        };
    void createOrUpdateUser(profile).catch((error) => {
      syncedUserRef.current = null;
      console.error("Failed to sync the player's profile:", error);
    });
  }, [user?.id, user?.isAnonymous, backendAuthenticated, createOrUpdateUser]);

  const profile = useQuery(api.user.getCurrentUser, backendAuthenticated ? {} : "skip");

  const login = useCallback(async (email: string, password: string) => {
    try {
      await accounts().signIn({ email: email.trim(), password });
      return {};
    } catch (error) {
      return failure(error, "Invalid credentials");
    }
  }, []);

  const register = useCallback(async (email: string, password: string) => {
    const trimmed = email.trim();
    try {
      await accounts().signUp({ email: trimmed, password, name: deriveUsernameFromEmail(trimmed) });
      return {};
    } catch (error) {
      return failure(error, "Registration failed");
    }
  }, []);

  const signInAsGuest = useCallback(async () => {
    try {
      await accounts().signInAsGuest();
      return {};
    } catch (error) {
      return failure(error, "Could not start guest session");
    }
  }, []);

  const logout = useCallback(async () => {
    await accounts().signOut();
    window.location.assign("/");
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        isLoading: false,
        isAuthenticated: user !== null,
        isBackendAuthenticated: backendAuthenticated,
        isBackendAuthLoading: user !== null && backendAuthLoading,
        isAnonymous: user?.isAnonymous ?? false,
        login,
        register,
        signInAsGuest,
        logout,
        profile: profile ?? null,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function usePlayerIdentity() {
  const { user, profile, isBackendAuthenticated } = useAuth();

  return {
    playerId: profile?.externalId ?? readSessionSubject() ?? user?.id ?? "anonymous",
    playerName: profile?.displayName || user?.name || "Lab Builder",
    isAuthenticated: isBackendAuthenticated,
  };
}

export function useLoginForm(onSuccess: () => void) {
  const { login, signInAsGuest } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isGuestLoading, setIsGuestLoading] = useState(false);


  const handleGuest = useCallback(async () => {
    setError(null);
    setIsGuestLoading(true);
    const result = await signInAsGuest();
    if (result.error) {
      setError(result.error.message);
      setIsGuestLoading(false);
      return;
    }
    onSuccess();
  }, [onSuccess, signInAsGuest]);

  const handleSubmit = useCallback(async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setIsSubmitting(true);

    const result = await login(email, password);
    if (result.error) {
      setError(result.error.message);
      setIsSubmitting(false);
      return;
    }

    onSuccess();
  }, [email, login, onSuccess, password]);

  return {
    email,
    password,
    error,
    isLoading: isSubmitting,
    isGuestLoading,
    setEmail,
    setPassword,
    handleGuest,
    handleSubmit,
  };
}

export const MAIN_MENU_ACCOUNT_CHIP_KIND = {
  signedOut: "signed_out",
  guest: "guest",
  profileLink: "profile_link",
  profilePending: "profile_pending",
} as const;

export type MainMenuAccountChipVm =
  | { kind: typeof MAIN_MENU_ACCOUNT_CHIP_KIND.signedOut }
  | { kind: typeof MAIN_MENU_ACCOUNT_CHIP_KIND.guest }
  | {
      kind: typeof MAIN_MENU_ACCOUNT_CHIP_KIND.profileLink;
      username: string;
      displayLine: string;
    }
  | {
      kind: typeof MAIN_MENU_ACCOUNT_CHIP_KIND.profilePending;
      displayLine: string;
    };

export function useMainMenuAccountChipVm(): MainMenuAccountChipVm {
  const { user, isBackendAuthenticated, isAnonymous, profile } = useAuth();

  if (!isBackendAuthenticated) {
    return { kind: MAIN_MENU_ACCOUNT_CHIP_KIND.signedOut };
  }

  if (isAnonymous) {
    return { kind: MAIN_MENU_ACCOUNT_CHIP_KIND.guest };
  }

  if (profile?.username) {
    return {
      kind: MAIN_MENU_ACCOUNT_CHIP_KIND.profileLink,
      username: profile.username,
      displayLine: profile.displayName || user?.name || "Director",
    };
  }

  return {
    kind: MAIN_MENU_ACCOUNT_CHIP_KIND.profilePending,
    displayLine: profile?.displayName || user?.name || "Director",
  };
}

export type DashboardScreenPhase = "loading" | "signed_out" | "guest" | "signed_in";

export function useDashboardScreenState() {
  const { user, profile, isBackendAuthenticated, isBackendAuthLoading, isAnonymous, logout } = useAuth();

  const phase: DashboardScreenPhase = isBackendAuthLoading
    ? "loading"
    : !isBackendAuthenticated
      ? "signed_out"
      : isAnonymous
        ? "guest"
        : "signed_in";

  return {
    phase,
    user,
    profile,
    logout,
    displayName: profile?.displayName ?? user?.name ?? "Lab Builder",
    email: user?.email ?? "Unknown",
    username: profile?.username ?? null,
  };
}

export function useSignupForm(onSuccess: () => void) {
  const { register, signInAsGuest } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isGuestLoading, setIsGuestLoading] = useState(false);


  const handleGuest = useCallback(async () => {
    setError(null);
    setIsGuestLoading(true);
    const result = await signInAsGuest();
    if (result.error) {
      setError(result.error.message);
      setIsGuestLoading(false);
      return;
    }
    onSuccess();
  }, [onSuccess, signInAsGuest]);

  const handleSubmit = useCallback(async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setIsSubmitting(true);

    const result = await register(email, password);
    if (result.error) {
      setError(result.error.message);
      setIsSubmitting(false);
      return;
    }

    onSuccess();
  }, [email, onSuccess, password, register]);

  return {
    email,
    password,
    error,
    isLoading: isSubmitting,
    isGuestLoading,
    setEmail,
    setPassword,
    handleGuest,
    handleSubmit,
  };
}
