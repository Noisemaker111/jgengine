import type { ExchangeIntent } from "./exchange";

const pending = new Map<string, string>();

export function exchangeRequest(gameId: string, intent: ExchangeIntent) {
  const key = `llmville.exchange.pending:${gameId}:${JSON.stringify(intent)}`;
  let id = pending.get(key);
  try {
    id = localStorage.getItem(key) ?? crypto.randomUUID();
    localStorage.setItem(key, id);
  } catch {
    id ??= crypto.randomUUID();
  }
  pending.set(key, id);
  return {
    id,
    resolve: () => {
      if (pending.get(key) !== id) return;
      pending.delete(key);
      try {
        if (localStorage.getItem(key) === id) localStorage.removeItem(key);
      } catch {
        return;
      }
    },
  };
}
