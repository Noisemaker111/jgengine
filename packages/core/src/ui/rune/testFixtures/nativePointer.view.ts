import type { RuneElementProps, RunePointerActivation } from "../element";
import { syncNativeSurface } from "../nativeSurface.view";
import { RuneNode } from "../nativeTree";

const events: { name: string; activation?: RunePointerActivation; value?: string }[] = [];
const node = (parent: RuneNode, props: RuneElementProps) => {
  const child = new RuneNode("rune-box");
  child.parent = parent;
  child.props = props;
  parent.children.push(child);
  return child;
};

const surface = new RuneNode("rune-surface");
surface.connected = true;
surface.props = { tabNavigation: true };
const source = node(surface, {
  label: "Source", pin: [10, 10, null, null], width: 180, height: 30, dragValue: "source", fill: "#224466",
  onPress: () => events.push({ name: "keyboard" }),
  onPointerActivate: activation => events.push({ name: "source", activation }),
  onContextMenu: activation => events.push({ name: "context", activation }),
});
const list = node(surface, { pin: [10, 55, null, null], height: 60, width: 180, scroll: true });
const first = node(list, {
  label: "First row", width: 180, height: 40, shrink: false, fill: "#446622",
  onPointerActivate: activation => events.push({ name: "first", activation }),
  onDrop: value => events.push({ name: "drop first", value }),
});
const last = node(list, {
  label: "Last row", width: 180, height: 40, shrink: false, fill: "#664422",
  onDrop: value => events.push({ name: "drop last", value }),
});

Object.assign(window, {
  pointerFixture: {
    events,
    contains: (x: number, y: number) => [source, first, last].map(row => row.containsPoint(x, y)),
  },
});
syncNativeSurface(surface);
