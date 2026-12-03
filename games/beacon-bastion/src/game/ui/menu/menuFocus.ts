/**
 * Which menu screen a command asked for: the title's or the pause's Settings and Credits verbs, and a
 * capture or a proof that names the screen it wants open. The open menu follows it; play clears it.
 */
export const menuFocus: { id: string | null } = { id: null };
const focusListeners = new Set<() => void>();

export function focusMenu(id: string | null): void {
  menuFocus.id = id;
  for (const listener of focusListeners) listener();
}

/** Follow focus changes while a menu is open. Returns an unsubscribe. */
export function onMenuFocus(listener: () => void): () => void {
  focusListeners.add(listener);
  return () => focusListeners.delete(listener);
}
