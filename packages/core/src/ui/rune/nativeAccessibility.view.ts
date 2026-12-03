import { nativeEnabled, nativeLabel, type RuneNode } from "./nativeTree";

type Control = HTMLButtonElement | HTMLInputElement | HTMLTextAreaElement;
type Projection = { peers: Set<NativeAccessibility>; setModal: (active: boolean) => void; release: () => void };
const projections = new WeakMap<HTMLCanvasElement, Projection>();

function ownProjection(canvas: HTMLCanvasElement): Projection {
  const parent = canvas.parentElement;
  const mirrors = new Map<HTMLElement, boolean>();
  let modal = false;
  const attach = (node: Node) => {
    if (!(node instanceof HTMLElement) || !node.hasAttribute("data-rune-a11y") || node.dataset["runeCanvas"] !== canvas.id || mirrors.has(node)) return;
    mirrors.set(node, node.inert);
    if (modal) node.inert = true;
  };
  const observe = new MutationObserver(records => {
    for (const record of records) record.addedNodes.forEach(attach);
  });
  if (parent !== null) {
    Array.from(parent.children).forEach(attach);
    observe.observe(parent, { childList: true });
  }
  return {
    peers: new Set(),
    setModal: active => {
      if (active === modal) return;
      modal = active;
      for (const [mirror, inert] of mirrors) mirror.inert = modal || inert;
    },
    release: () => {
      observe.disconnect();
      for (const [mirror, inert] of mirrors) mirror.inert = inert;
    },
  };
}

function attribute(element: HTMLElement, name: string, value: string | undefined): void {
  if (value === undefined) {
    if (element.hasAttribute(name)) element.removeAttribute(name);
  } else if (element.getAttribute(name) !== value) element.setAttribute(name, value);
}

/** Browser semantics for an opted-in Rune surface. Only Rune paints and hit-tests the UI. @internal */
export class NativeAccessibility {
  private readonly group = document.createElement("div");
  private readonly controls = new WeakMap<RuneNode, Control>();
  private readonly text = new WeakMap<RuneNode, HTMLElement>();
  private modal: RuneNode | undefined;
  private returnFocus: HTMLElement | undefined;

  constructor(private readonly canvas: HTMLCanvasElement, private readonly layerId: number, private readonly zIndex: number) {
    const projection = projections.get(canvas) ?? ownProjection(canvas);
    projection.peers.add(this);
    projections.set(canvas, projection);
    this.syncLayers(projection);
    Object.assign(this.group.style, {
      position: "fixed", top: "0", left: "0", width: "1px", height: "1px",
      overflow: "hidden", clipPath: "inset(50%)", pointerEvents: "none", whiteSpace: "nowrap",
    });
    this.group.addEventListener("keydown", this.key);
    this.group.addEventListener("keyup", event => event.stopPropagation());
    canvas.after(this.group);
  }

  static contains(canvas: HTMLCanvasElement, target: EventTarget | null): boolean {
    if (!(target instanceof Node)) return false;
    for (const peer of projections.get(canvas)?.peers ?? []) if (peer.group.contains(target)) return true;
    return false;
  }

  isFocused(node: RuneNode): boolean { return this.controls.get(node) === document.activeElement; }

  sync(nodes: readonly RuneNode[]): void {
    const modal = nodes[0]?.props.modal ? nodes[0] : undefined;
    const active = document.activeElement;
    const hadFocus = active instanceof HTMLElement && this.group.contains(active);
    const changedScope = modal !== this.modal;
    if (modal !== undefined && this.modal === undefined && hadFocus) this.returnFocus = active;
    this.modal = modal;
    const title = modal === undefined ? undefined : modal.props.label ??
      nodes.find(node => node.props.role === "dialog" && node.props.label)?.props.label ?? "Dialog";
    attribute(this.group, "role", modal === undefined ? undefined : "dialog");
    attribute(this.group, "aria-modal", modal === undefined ? undefined : "true");
    attribute(this.group, "aria-label", title);

    const desired: HTMLElement[] = [];
    for (const node of nodes) {
      const field = node.tag === "rune-field";
      if (!field && node.props.onPress === undefined) {
        if (modal === undefined || node.tag !== "rune-text") continue;
        let controlCaption = false;
        for (let parent = node.parent; parent !== null && parent !== modal; parent = parent.parent) {
          if (parent.props.onPress === undefined && parent.tag !== "rune-field") continue;
          controlCaption = true;
          break;
        }
        const label = nativeLabel(node).trim();
        if (controlCaption || label.length === 0 || label === title) continue;
        const text = this.text.get(node) ?? document.createElement("span");
        if (text.textContent !== label) text.textContent = label;
        this.text.set(node, text);
        desired.push(text);
        continue;
      }
      const tag = field ? node.props.multiline && !node.props.secret ? "TEXTAREA" : "INPUT" : "BUTTON";
      let element = this.controls.get(node);
      if (element?.tagName !== tag) {
        element = this.create(node, tag);
        this.controls.set(node, element);
      }
      const label = nativeLabel(node).trim() || node.props.tooltip || (field ? node.props.placeholder || "Text" : "");
      attribute(element, "aria-label", label || undefined);
      if (!field) attribute(element, "aria-pressed", node.props.pressed === undefined ? undefined : String(node.props.pressed));
      const disabled = !nativeEnabled(node);
      if (element.disabled !== disabled) element.disabled = disabled;
      if (element instanceof HTMLInputElement) {
        const type = node.props.secret ? "password" : "text";
        if (element.type !== type) element.type = type;
      }
      if (!(element instanceof HTMLButtonElement) && element.value !== (node.props.value ?? "")) element.value = node.props.value ?? "";
      desired.push(element);
    }

    const retained = new Set<Element>(desired);
    for (const element of Array.from(this.group.children)) if (!retained.has(element)) element.remove();
    let next = this.group.firstElementChild;
    for (const element of desired) {
      if (element === next) next = next.nextElementSibling;
      else this.group.insertBefore(element, next);
    }
    this.scope();
    if (this.group.hidden) return;
    if (changedScope && modal === undefined && this.returnFocus !== undefined) {
      const restore = this.returnFocus;
      this.returnFocus = undefined;
      if (hadFocus || document.activeElement === document.body) {
        (this.group.contains(restore) && !restore.matches(":disabled") ? restore : this.canvas).focus({ preventScroll: true });
      }
    } else if (hadFocus && (!this.group.contains(active) || active.matches(":disabled"))) {
      const preferred = nodes.find(node => node.tag === "rune-field" && node.props.autoFocus && nativeEnabled(node));
      const first = (preferred === undefined ? undefined : this.controls.get(preferred)) ?? this.group.querySelector<Control>("button:enabled, input:enabled, textarea:enabled");
      (modal === undefined ? this.canvas : first)?.focus({ preventScroll: true });
    } else if (hadFocus && document.activeElement !== active) {
      active.focus({ preventScroll: true });
    }
  }

  private create(node: RuneNode, tag: "BUTTON" | "INPUT" | "TEXTAREA"): Control {
    const element = document.createElement(tag === "BUTTON" ? "button" : tag === "INPUT" ? "input" : "textarea");
    element.tabIndex = -1;
    const available = () => element.isConnected && this.group.contains(element) && !this.group.hidden && nativeEnabled(node);
    element.addEventListener("focus", () => {
      if (!available()) return;
      node.focus();
      node.scrollIntoView();
    });
    if (element instanceof HTMLButtonElement) {
      element.type = "button";
      element.addEventListener("click", () => {
        if (!available()) return;
        element.focus({ preventScroll: true });
        if (available()) node.props.onPress?.();
      });
    } else {
      element.autocomplete = "off";
      const replace = () => {
        if (available() && element.value !== (node.props.value ?? "")) (node.props.onReplace ?? node.props.onEdit)?.(element.value);
      };
      element.addEventListener("input", event => { if (!(event instanceof InputEvent && event.isComposing)) replace(); });
      element.addEventListener("compositionend", replace);
      element.addEventListener("keydown", event => {
        if (event instanceof KeyboardEvent && available() && event.key === "Enter" && !event.isComposing && !node.props.multiline) {
          event.preventDefault();
          if (!event.repeat) node.props.onSubmit?.(element.value);
        }
      });
    }
    return element;
  }

  private readonly key = (event: KeyboardEvent): void => {
    event.stopPropagation();
    if (this.modal === undefined || this.group.hidden || event.isComposing || event.defaultPrevented) return;
    if (event.key === "Escape" && this.modal.props.onBack !== undefined) {
      event.preventDefault();
      this.modal.props.onBack();
    } else if (event.key === "Tab") {
      const controls = Array.from(this.group.querySelectorAll<Control>("button:enabled, input:enabled, textarea:enabled"));
      if (controls.length === 0) return;
      event.preventDefault();
      const next = controls.findIndex(control => control === event.target) + (event.shiftKey ? -1 : 1);
      controls[(next + controls.length) % controls.length]?.focus({ preventScroll: true });
    }
  };

  private scope(): void {
    const projection = projections.get(this.canvas);
    if (projection === undefined) return;
    let top: NativeAccessibility | undefined;
    for (const peer of projection.peers) if (peer.modal !== undefined && (top === undefined || peer.zIndex >= top.zIndex)) top = peer;
    for (const peer of projection.peers) {
      const hidden = top !== undefined && peer !== top;
      if (peer.group.hidden !== hidden) peer.group.hidden = hidden;
    }
    projection.setModal(top !== undefined);
  }

  private syncLayers(projection: Projection): void {
    if (projection.peers.size === 0) delete this.canvas.dataset["runeProjectedLayers"];
    else this.canvas.dataset["runeProjectedLayers"] = [...projection.peers].map(peer => `__layer_${peer.layerId}`).join(" ");
  }

  destroy(): void {
    this.group.remove();
    const projection = projections.get(this.canvas);
    if (projection === undefined) return;
    projection.peers.delete(this);
    this.syncLayers(projection);
    if (projection.peers.size === 0) {
      projection.release();
      projections.delete(this.canvas);
    } else this.scope();
  }
}
