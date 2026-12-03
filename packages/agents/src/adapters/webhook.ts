import type { AgentAdapter } from "../feed";

export interface WebhookAdapter extends AgentAdapter {
  readonly ingestToken: string;
}

export function webhook(options: { source: string; token: string; text?: boolean }): WebhookAdapter {
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(options.source)) throw new Error("webhook source must be lowercase letters, digits and dashes");
  if (options.token.length < 16) throw new Error("webhook token must be at least 16 characters");
  return {
    source: options.source,
    text: options.text ?? false,
    ingestToken: options.token,
    start() {},
  };
}

export function isWebhook(adapter: AgentAdapter): adapter is WebhookAdapter {
  return typeof (adapter as Partial<WebhookAdapter>).ingestToken === "string";
}
