import { syncNativeSurface } from "../nativeSurface.view";
import { RuneNode } from "../nativeTree";

const surface = new RuneNode("rune-surface");
surface.connected = true;
surface.props = { modal: true };
const field = new RuneNode("rune-field");
field.parent = surface;
field.props = {
  label: "Offer price", role: "textbox", value: "", width: 200, height: 48,
  onReplace(value: string) {
    field.props = { ...field.props, value, rev: 1 };
    surface.dirty = true;
    syncNativeSurface(surface);
  },
};
surface.children = [field];
syncNativeSurface(surface);
