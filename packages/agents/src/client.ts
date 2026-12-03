import { applyEvent, type AgentEntity, type AgentEvent, type FeedFrame } from "./schema";

export const AGENTS_FEED_URL = "/__jgengine/agents/feed";

export type AgentFeedListener = (event: AgentEvent | null, entity: AgentEntity | null) => void;

export class AgentFeedClient {
  readonly entities = new Map<string, AgentEntity>();
  readonly notices: Array<{ source: string; message: string }> = [];
  private readonly listeners = new Set<AgentFeedListener>();
  seq = 0;

  receive(frame: FeedFrame): void {
    if (frame.t === "hello") {
      this.entities.clear();
      for (const entity of frame.entities) this.entities.set(entity.id, entity);
      this.seq = frame.seq;
      this.notify(null, null);
      return;
    }
    if (frame.t === "notice") {
      this.notices.push({ source: frame.source, message: frame.message });
      if (this.notices.length > 50) this.notices.shift();
      return;
    }
    this.seq = frame.seq;
    const entity = applyEvent(this.entities, frame.event);
    this.notify(frame.event, entity);
  }

  on(listener: AgentFeedListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(event: AgentEvent | null, entity: AgentEntity | null): void {
    for (const listener of this.listeners) listener(event, entity);
  }
}

export interface AgentFeedConnection {
  readonly client: AgentFeedClient;
  close(): void;
}

export function connectAgentFeed(url: string = AGENTS_FEED_URL, client = new AgentFeedClient()): AgentFeedConnection {
  const source = new EventSource(url);
  source.onmessage = (message: MessageEvent<string>) => {
    try {
      client.receive(JSON.parse(message.data) as FeedFrame);
    } catch {
      return;
    }
  };
  return { client, close: () => source.close() };
}
