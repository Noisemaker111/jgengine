export const PREVIEW_DOMAIN = "jgengine-preview.pages.dev";
const PULLS = "https://api.github.com/repos/Noisemaker111/jgengine/pulls?state=open&base=main&per_page=100";

export interface PreviewEntry {
  branch: string;
  title: string;
  number: number | null;
  head: string | null;
  origin: string;
  commit: string | null;
}

interface Pull {
  number: number;
  title: string;
  head: { sha: string };
}

export async function loadPreviews(origin: string, signal: AbortSignal, request = fetch): Promise<PreviewEntry[]> {
  const pulls: Pull[] = [];
  for (let page = 1; ; page++) {
    const response = await request(`${PULLS}&page=${page}`, { signal });
    if (!response.ok) throw new Error(`GitHub returned ${response.status}`);
    const batch = await response.json() as Pull[];
    pulls.push(...batch);
    if (batch.length < 100) break;
  }

  const entries = [
    { branch: "main", title: "Main", number: null, head: null },
    ...pulls.map((pr) => ({ branch: `pr-${pr.number}`, title: pr.title, number: pr.number, head: pr.head.sha })),
  ];
  const isLocal = ["127.0.0.1", "localhost"].includes(new URL(origin).hostname);
  return Promise.all(entries.map(async (entry) => {
    const url = isLocal && entry.number === null ? origin : `https://${entry.branch}.${PREVIEW_DOMAIN}`;
    let commit: string | null = null;
    try {
      const response = await request(`${url}/__preview.json`, { signal, cache: "no-store" });
      if (response.ok) {
        const manifest = await response.json() as { branch?: string; commit?: string };
        if (manifest.branch === entry.branch && /^[a-f0-9]{40}$/.test(manifest.commit ?? "")) commit = manifest.commit ?? null;
      }
    } catch {
      if (signal.aborted) signal.throwIfAborted();
    }
    return { ...entry, origin: url, commit };
  }));
}
