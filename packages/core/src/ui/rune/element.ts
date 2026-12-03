import type { UiNode } from "../jsx/element";
import type { Ref } from "../jsx/types";
import type { Live } from "../liveValue";

/** Rune colours use hex RGB/RGBA values, never a CSS declaration. */
export type RuneColor = string;
/** Native layout sizes are points or a fraction of the parent. */
export type RuneSize = number | { fraction: number };
/** Direct Rune element methods. Numbers are points; angles are radians. */
export interface RuneStyle {
  x?: number;
  y?: number;
  scale?: number;
  columns?: number;
  fill?: RuneColor;
  gradient?: { angle: number; stops: readonly (readonly [number, RuneColor])[] };
  radius?: number;
  border?: { width: number; color: RuneColor };
  shadow?: { y: number; blur: number; color: RuneColor; x?: number; spread?: number; inset?: boolean };
  radial?: { center: readonly [number, number]; radius: readonly [number, number]; stops: readonly (readonly [number, RuneColor])[] };
  blur?: number;
  opacity?: number;
  width?: RuneSize;
  height?: RuneSize;
  minWidth?: number;
  maxWidth?: number;
  minHeight?: number;
  maxHeight?: number;
  padding?: number | readonly [number, number, number, number];
  gap?: number;
  pin?: readonly [number | null, number | null, number | null, number | null];
  grow?: number;
  shrink?: boolean;
  justify?: "start" | "center" | "end" | "between" | "evenly";
  items?: "start" | "center" | "end" | "stretch";
  clip?: boolean;
  hover?: RuneColor;
  press?: RuneColor;
  motion?: { duration: number; bounce: number };
  shape?: { points: readonly (readonly [number, number])[]; viewBox: readonly [number, number] };
}

/** Text styling maps to Rune's TextStyle; it never inherits a browser font. */
export interface RuneFont {
  size?: number;
  weight?: number;
  family?: string;
  mono?: boolean;
  color?: RuneColor;
  tracking?: number;
  align?: "left" | "center" | "right";
}

/** Props shared by native elements and their optional DOM tooling host. */
export type RuneBoundStyle = { [K in keyof RuneStyle]: Live<RuneStyle[K]> };
export type RuneBoundFont = { [K in keyof RuneFont]: Live<RuneFont[K]> };

export interface RuneElementProps extends RuneBoundStyle, RuneBoundFont {
  children?: UiNode;
  /** On a surface: its stacking order among the page's Rune surfaces (default 40, a game's UI). */
  layer?: number;
  /** Opt into browser semantics and put a nonmodal surface in the browser's Tab order. */
  tabNavigation?: boolean;
  ref?: Ref<RuneElement>;
  id?: string;
  label?: string;
  role?: string;
  /** Pressed state for a toggle action, announced on surfaces with tabNavigation. */
  pressed?: boolean;
  /** Selection state for a tree item or tab, announced on surfaces with tabNavigation. */
  selected?: boolean;
  /** Expansion state for a control or tree item, announced on surfaces with tabNavigation. */
  expanded?: boolean;
  /** The tree item currently navigated by its parent tree. */
  activeItem?: boolean;
  /** Value and limits for a slider, announced on surfaces with tabNavigation. */
  range?: { min: number; max: number; value: number };
  /** Separator orientation, announced on surfaces with tabNavigation. */
  orientation?: "vertical" | "horizontal";
  disabled?: Live<boolean>;
  hidden?: Live<boolean>;
  modal?: boolean;
  text?: Live<string>;
  direction?: "row" | "column";
  scroll?: boolean;
  svg?: string;
  image?: string;
  fit?: "cover" | "contain";
  onPress?: () => void;
  onFocus?: () => void;
  onValue?: (value: number) => void;
  onCommit?: (value: number) => void;
  onAdjust?: (delta: -1 | 1) => void;
  onKey?: (code: string) => void;
  onEdit?: (text: string) => void;
  /** Native field: Enter (single line) submitted this text. */
  onSubmit?: (text: string) => void;
  /** Native field: the page replaced its text from outside Rune (the phone keyboard proxy). */
  onReplace?: (text: string) => void;
  autoFocus?: boolean;
  /** Native field text, taken by Rune whenever `rev` changes. */
  value?: string;
  rev?: number;
  placeholder?: string;
  multiline?: boolean;
  secret?: boolean;
  onBack?: () => void;
  tooltip?: string;
  drag?: boolean;
  onDrag?: (gesture: RuneGesture) => void;
  onHover?: (inside: boolean) => void;
  holdMs?: number;
  dragValue?: string;
  onDrop?: (value: string) => void;
  spans?: Live<readonly RuneSpan[]>;
  /** Browser primary activation with pointer metadata, in place of the pointer's onPress. Keyboard still uses onPress. */
  onPointerActivate?: (event: RunePointerActivation) => void;
  /** Browser context menu request targeting this native element. */
  onContextMenu?: (event: RunePointerActivation) => void;
  /** Handle a key when this element or a descendant has keyboard focus. Return true to consume it. */
  onFocusedKey?: (event: RuneFocusedKey) => boolean;
  /** Opt an action out of keyboard navigation (it can still be focused by pointer). */
  tabStop?: boolean;
  /** A field lost focus, navigated away, or was cancelled with Escape. */
  onFieldLeave?: (reason: RuneFieldLeaveReason) => void;
  /** Native scroll viewport offset and extent, reported only when they change. */
  onScrollMetrics?: (metrics: RuneScrollMetrics) => void;
}

/** Rune's committed scroll viewport geometry in layout points. */
export interface RuneScrollMetrics {
  offsetX: number;
  offsetY: number;
  viewportWidth: number;
  viewportHeight: number;
  contentWidth: number;
  contentHeight: number;
}

/** An input key dispatched within the focused native subtree. */
export interface RuneFocusedKey {
  key: string;
  code: string;
  repeat: boolean;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

/** Why native text entry ended without a submit. */
export type RuneFieldLeaveReason = "blur" | "tab" | "escape";

/** Pointer metadata from the browser, with click count scoped to the Rune control. */
export interface RunePointerActivation {
  clientX: number;
  clientY: number;
  button: number;
  clickCount: number;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

/** Rich text ranges use UTF-8 byte offsets, like Rune's native Span API. */
export interface RuneSpan { start: number; end: number; color?: RuneColor; weight?: number; size?: number; mono?: boolean; italic?: boolean; underline?: RuneColor; }

/** Native pointer/touch gesture in element-local layout points. */
export interface RuneGesture {
  phase: "down" | "move" | "up";
  x: number;
  y: number;
  width: number;
  height: number;
  cancelled: boolean;
  /** Viewport coordinates when the element has committed layout. */
  clientX?: number;
  clientY?: number;
}

/** Host handle for native focus and scrolling; no DOM element is allocated. */
export interface RuneElement {
  focus(): void;
  scrollIntoView(): void;
  /** Seek this scroll viewport even if the destination children are not mounted. */
  scrollTo(x: number, y: number): void;
  /** Whether the point lies in this element's enabled, scroll-clipped native layout. */
  containsPoint(clientX: number, clientY: number): boolean;
}
