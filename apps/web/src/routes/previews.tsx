/** @jsxImportSource @jgengine/core/ui/jsx */
import { useEffect, useState } from "@jgengine/core/ui/jsx";

import { Page } from "../components/Layout";
import { loadPreviews, type PreviewEntry } from "../api/github/previews";
import { definePage } from "../site/routes";

export const Route = definePage({
  head: () => ({ meta: [{ title: "Playable previews · jgengine" }, { name: "robots", content: "noindex, nofollow" }], links: [] }),
  component: Previews,
});

function Previews() {
  const [entries, setEntries] = useState<PreviewEntry[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    void loadPreviews(window.location.origin, abort.signal).then(setEntries, () => {
      if (!abort.signal.aborted) setFailed(true);
    });
    return () => abort.abort();
  }, []);

  return (
    <Page>
      <section className="mx-auto max-w-4xl px-4 py-16 sm:px-6">
        <p className="eyebrow">Development builds</p>
        <h1 className="font-display mt-2 text-4xl font-extrabold text-fg">Playable previews</h1>
        <p className="mt-3 max-w-2xl text-muted">
          Play changes before they ship. Each link opens the last successful build of main or an open pull request.
          These are public test builds; don’t enter real credentials or data.
        </p>
        {failed ? (
          <p className="mt-8 text-muted">Couldn’t load the list. Try again or check <a className="link" href="https://github.com/Noisemaker111/jgengine/pulls">open pull requests</a>.</p>
        ) : entries === null ? (
          <p role="status" className="mt-8 text-muted">Checking builds…</p>
        ) : (
          <ul className="mt-8 divide-y divide-line border-y border-line">
            {entries.map(({ branch, title, number, origin, commit, head }) => (
              <li key={branch} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-4">
                <div className="min-w-0 max-w-full break-words">
                  {number === null
                    ? <h2 className="font-semibold text-fg">Main</h2>
                    : <a className="link font-semibold" href={`https://github.com/Noisemaker111/jgengine/pull/${number}`}>#{number} {title}</a>}
                  <p className="mt-1 text-sm text-muted">
                    {commit === null ? "No verified build" : `Built from ${commit.slice(0, 9)}${head !== null && head !== commit ? " · newer commit not published" : ""}`}
                  </p>
                </div>
                {commit !== null && (
                  <div className="flex flex-wrap gap-4 text-sm">
                    <a className="link" href={origin}>Open site</a>
                    <a className="link" href={`${origin}/games`}>Play games</a>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </Page>
  );
}
