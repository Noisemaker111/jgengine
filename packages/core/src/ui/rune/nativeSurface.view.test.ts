import { expect, test } from "bun:test";
import { RunePointerClicks } from "./activation";
import { nativeFieldKey, nextAutoFocusField } from "./nativeSurface.view";
import { RuneNode } from "./nativeTree";

test("browser click counts restart on another Rune row or after a drag or cancellation", () => {
  const clicks = new RunePointerClicks<string>();
  const point = { clientX: 10, clientY: 10 };
  clicks.down("first", 1, point);
  expect(clicks.click("first", point, 1)).toBe(1);
  clicks.down("second", 1, point);
  expect(clicks.click("second", point, 2)).toBe(1);
  clicks.down("second", 1, point);
  expect(clicks.click("second", point, 3)).toBe(2);
  clicks.down("second", 1, point);
  clicks.move(1, { ...point, clientX: 20 });
  expect(clicks.click("second", point, 4)).toBeNull();
  clicks.down("first", 1, point);
  clicks.cancel(1);
  expect(clicks.click("first", point, 1)).toBeNull();
});

test("an edited native field owns every key before captures, back and navigation; Escape and Tab leave it",() => {
  for (const code of ["KeyW","KeyP","Enter","Space","ArrowLeft","ArrowDown","Backspace"]) expect(nativeFieldKey(code,true)).toBe("field");
  expect(nativeFieldKey("Escape",true)).toBe("leave");
  expect(nativeFieldKey("Tab",true)).toBe("leave-navigate");
  for (const code of ["KeyW","Escape","Tab"]) expect(nativeFieldKey(code,false)).toBeNull();
});

test("an autoFocus field takes the keyboard once when it appears, never a disabled or plain one",() => {
  const field = (props: Record<string, unknown>) => { const node = new RuneNode("rune-field"); node.props = props; return node; };
  const plain = field({}), off = field({ autoFocus: true, disabled: true }), chat = field({ autoFocus: true });
  const seen = new WeakSet<RuneNode>();
  expect(nextAutoFocusField([plain, off, chat], seen)).toBe(chat);
  expect(nextAutoFocusField([plain, off, chat], seen)).toBeNull();
  const reopened = field({ autoFocus: true });
  expect(nextAutoFocusField([plain, reopened], seen)).toBe(reopened);
});
