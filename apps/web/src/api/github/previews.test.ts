import { expect, test } from "bun:test";

import { loadPreviews } from "./previews";

test("shows only PRs listed by GitHub and differentiates old and not-yet-published builds", async () => {
  const current = "a".repeat(40);
  const old = "b".repeat(40);
  const forkTitle = "<b>Fix the camera</b>";
  const entries = await loadPreviews("http://localhost:4176", new AbortController().signal, async (url) => {
    if (String(url).startsWith("https://api.github.com/")) return Response.json([
      { number: 41, title: forkTitle, head: { sha: current } },
      { number: 42, title: "Other change", head: { sha: current } },
    ]);
    const host = new URL(String(url)).hostname;
    if (host === "localhost") return Response.json({ branch: "main", commit: current });
    if (host.startsWith("pr-41.")) return Response.json({ branch: "pr-41", commit: old });
    return Response.json({ branch: "main", commit: current });
  });
  expect(entries).toEqual([
    { branch: "main", title: "Main", number: null, head: null, origin: "http://localhost:4176", commit: current },
    { branch: "pr-41", title: forkTitle, number: 41, head: current, origin: "https://pr-41.jgengine-preview.pages.dev", commit: old },
    { branch: "pr-42", title: "Other change", number: 42, head: current, origin: "https://pr-42.jgengine-preview.pages.dev", commit: null },
  ]);
});
