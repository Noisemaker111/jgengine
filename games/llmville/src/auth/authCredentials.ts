import {
  deriveUsernameFromEmail,
  isValidGameUsername,
  normalizeLoginUsername,
} from "@llmville/game/auth/loginIdentifier";

export { deriveUsernameFromEmail };

/** Resolve the stored profile handle. */
export function resolveAuthUsername(
  profile: { username?: string | null } | null | undefined,
): string | null {
  const stored = profile?.username ? normalizeLoginUsername(profile.username) : "";
  return isValidGameUsername(stored) ? stored : null;
}
