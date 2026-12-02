import { navigate } from "../screens/screenRouter";
import { api } from "@llmville/backend/convex/_generated/api";
import { useMutation, useQuery } from "convex/react";
import { useCallback, useEffect, useState } from "@jgengine/core/ui/jsx";

import { BASE_POWER_CAPACITY_KW } from "@llmville/game/infrastructure/infrastructure";
import { useAuth } from "../auth";
import { resolveAuthUsername } from "../auth/authCredentials";
import { formatChunkLoadError } from "../runtime/chunkLoadError";
import { clearAllLocalGamePersistence } from "./localGameState";

const PROFILE_USERNAME_REGEX = /^[a-z0-9_]{3,24}$/;

export function sanitizeProfileUsernameKeystroke(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9_]/g, "");
}

function normalizeProfileUsernameInput(raw: string): string {
  return sanitizeProfileUsernameKeystroke(raw.trim());
}

interface UseProfileScreenParams {
  usernameParam: string;
}

function normalizeProfileRouteUsername(raw: string): string {
  return raw.toLowerCase().trim().replace(/^@/, "");
}

export function useProfileScreen({ usernameParam }: UseProfileScreenParams) {
  const { isAuthenticated, convexUser, logout } = useAuth();
  const normalizedUsername = normalizeProfileRouteUsername(usernameParam);
  const publicProfile = useQuery(api.user.getPublicProfileByUsername, { username: normalizedUsername });
  const updateProfile = useMutation(api.user.updateProfile);

  const [isEditing, setIsEditing] = useState(false);
  const [username, setUsername] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [usernameCheck, setUsernameCheck] = useState("");

  const isOwnProfile =
    isAuthenticated
    && convexUser !== null
    && convexUser !== undefined
    && convexUser.username?.toLowerCase() === normalizedUsername;

  useEffect(() => {
    if (publicProfile?.username) {
      setUsername(publicProfile.username);
    }
  }, [publicProfile?.username]);

  const handleSave = async () => {
    if (!isOwnProfile || !publicProfile?.username) {
      return;
    }

    setError(null);
    setSaving(true);
    try {
      const trimmedUsername = normalizeProfileUsernameInput(username);
      await updateProfile({
        displayName: trimmedUsername || publicProfile.username,
        ...(trimmedUsername ? { username: trimmedUsername } : {}),
      });
      if (trimmedUsername && trimmedUsername !== normalizedUsername) {
        navigate({ to: "/profile/$username", params: { username: trimmedUsername } });
      }
      setIsEditing(false);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  };

  const handleCancel = () => {
    setUsername(publicProfile?.username ?? "");
    setError(null);
    setIsEditing(false);
  };

  const usernameAvailable = useQuery(
    api.user.isUsernameAvailable,
    isOwnProfile && usernameCheck && convexUser
      ? { username: usernameCheck, excludeExternalId: convexUser.externalId }
      : "skip",
  );

  const typedUsername = normalizeProfileUsernameInput(username);
  const isCheckingUsername =
    isOwnProfile
    && typedUsername.length >= 3
    && typedUsername !== (publicProfile?.username ?? "");
  const usernameTaken = isCheckingUsername && usernameAvailable === false;
  const checkingUsername = isCheckingUsername && usernameAvailable === undefined;
  const hasValidUsername = PROFILE_USERNAME_REGEX.test(typedUsername);

  const isLoading = publicProfile === undefined;

  return {
    isLoading,
    publicProfile,
    isOwnProfile,
    isEditing,
    setIsEditing,
    username,
    setUsername,
    saving,
    error,
    usernameCheck,
    setUsernameCheck,
    usernameTaken,
    checkingUsername,
    hasValidUsername,
    handleSave,
    handleCancel,
    logout,
    disableSave: saving || !hasValidUsername || (isCheckingUsername && (usernameTaken || checkingUsername)),
  };
}

export interface GamePlayerProfile {
  walkSpeedLevel: number;
  trainingDurationMultiplier: number;
  powerCapacityKw: number;
}

export function normalizePlayerProfile(
  profile: Partial<GamePlayerProfile> | null | undefined,
): GamePlayerProfile {
  return {
    walkSpeedLevel: profile?.walkSpeedLevel ?? 0,
    trainingDurationMultiplier: profile?.trainingDurationMultiplier ?? 1,
    powerCapacityKw: profile?.powerCapacityKw ?? BASE_POWER_CAPACITY_KW,
  };
}
