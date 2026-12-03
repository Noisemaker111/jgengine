import { syncNativeSurface } from "../nativeSurface.view";
import { RuneNode } from "../nativeTree";

const surface = new RuneNode("rune-surface");
surface.connected = true;
surface.props = { modal: true };
const scroll = new RuneNode("rune-view");
scroll.parent = surface;
scroll.props = { width: 377, height: 450, scroll: true };
const spacer = new RuneNode("rune-view");
spacer.parent = scroll;
spacer.props = { width: 200, height: 298, minHeight: 298 };
const field = new RuneNode("rune-field");
field.parent = scroll;
const change = (value: string) => {
  field.props = { ...field.props, value };
  surface.dirty = true;
  syncNativeSurface(surface);
};
field.props = {
  label: "Offer price", role: "textbox", value: "", width: 200, height: 48,
  onEdit: change, onReplace: change,
};
scroll.children = [spacer, field];
surface.children = [scroll];
syncNativeSurface(surface);
