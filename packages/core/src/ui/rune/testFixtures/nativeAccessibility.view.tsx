/** @jsxImportSource @jgengine/core/ui/jsx */
import { useState } from "../../jsx";
import { createRoot } from "../../jsx/client.view";
import { bind, type RuneTheme } from "../primitives";
import { RuneAction, RuneField, RuneLabel, RuneRoot, RuneView } from "../primitives.view";

const theme: RuneTheme = { colors: {}, text: {}, variants: {}, motion: { duration: 0, distance: 0, bounce: 0 } };
const root = createRoot(document.getElementById("rune-fixture")!);
let liveLabel = "Live label";
const fixture = {
  rename: () => { liveLabel = "Updated live label"; },
  submitted: "",
  unmount: () => root.unmount(),
};
Object.assign(window, { runeAxFixture: fixture });

function Shell() {
  const [pressed, setPressed] = useState(false);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const close = () => setOpen(false);
  return <>
    <RuneRoot theme={theme} layer={45}>
      <RuneAction run={() => {}}>Not opted in</RuneAction>
    </RuneRoot>
    <RuneRoot theme={theme} layer={50} tabNavigation>
      <RuneAction run={() => {}}>Other Rune surface</RuneAction>
    </RuneRoot>
    <RuneRoot theme={theme} layer={60} tabNavigation>
      <RuneAction run={() => setPressed(value => !value)} label="Toggle grid" pressed={pressed}>Grid</RuneAction>
      <RuneAction run={() => setOpen(true)}>Open palette</RuneAction>
      <RuneView disabled><RuneAction run={() => {}}>Unavailable action</RuneAction></RuneView>
      <RuneView hidden={bind(() => pressed)}><RuneAction run={() => {}}><RuneLabel value={bind(() => liveLabel)} /></RuneAction></RuneView>
      {open ? <RuneView modal role="dialog" label="Command palette" onBack={close}>
        <RuneLabel value="Type to search commands." />
        <RuneField value={query} onChange={setQuery} onSubmit={value => { fixture.submitted = value; }}
          label="Search commands" autoFocus width={200} height={40} />
        <RuneAction run={close}>Close palette</RuneAction>
      </RuneView> : null}
    </RuneRoot>
  </>;
}

root.render(<Shell />);
