/**
 * A recorder for the conversation list's scroll, to find what moves it when nobody scrolled: off unless switched on
 * (`?scrolllog=1` in the address, or Ctrl+Option+Cmd+L / Ctrl+Alt+Win+L, kept in this browser until switched off).
 *
 * It keeps the last few seconds of what can move the list: the person's gestures, every write to its scroll position
 * (with the reason the code gave, `scrollWhy`), its size and content height each frame, the composer's height, typing
 * and input-method composition, and where a row on screen stands each frame. A move of what is on screen with no
 * gesture just before it is a jump: it is kept with the moments before it. A small button in a corner copies the report
 * (and marks "the person saw a jump now"), to paste wherever it is read.
 *
 * Debug only: nothing here runs, and nothing is patched, while it is off.
 */

const STORE = "ac.scrollLog";
const RING = 3000;
/** A move with no gesture this close before it is the code's or the layout's. */
const GESTURE_MS = 300;
/** What is on screen moving this far between two frames, with no gesture, is a jump. */
const JUMP_PX = 12;
const BEFORE_MS = 1500;
const AFTER_MS = 400;
const JUMPS_KEPT = 15;

interface Entry {
  t: number;
  kind: string;
  detail: string;
}

let ring: Entry[] = [];
let jumps: { at: number; label: string; lines: string[] }[] = [];
let pendingJumps: { at: number; label: string }[] = [];
let why: string | null = null;
let origin = 0;
let button: HTMLButtonElement | null = null;

export function scrollLogOn(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const asked = new URLSearchParams(window.location.search).get("scrolllog");
    if (asked === "1") localStorage.setItem(STORE, "1");
    if (asked === "0") localStorage.setItem(STORE, "0");
    const kept = localStorage.getItem(STORE);
    // The desktop app has no address bar and a shortcut the system may take first: there it is on until switched off.
    return kept === "1" || (kept !== "0" && inDesktopApp());
  } catch {
    return false;
  }
}

const inDesktopApp = () => "__TAURI_INTERNALS__" in window || "__TAURI__" in window;

/** The shortcut that switches the recorder on or off, in any window of the app; the page reloads. */
export function listenForScrollLogToggle(): () => void {
  const onKey = (e: KeyboardEvent) => {
    if (e.code !== "KeyL" || !e.ctrlKey || !e.altKey || !e.metaKey) return;
    e.preventDefault();
    try {
      localStorage.setItem(STORE, scrollLogOn() ? "0" : "1");
    } catch {
      return;
    }
    window.location.reload();
  };
  window.addEventListener("keydown", onKey, true);
  return () => window.removeEventListener("keydown", onKey, true);
}

/** Names the next write to a list's scroll position in the recorder (a no-op while it is off). */
export function scrollWhy(reason: string) {
  if (!origin) return;
  why = reason;
  queueMicrotask(() => {
    why = null;
  });
}

/** Something the page did that can move the list (a page of messages arriving, rows trimmed), in the recorder. */
export function scrollNote(kind: string, detail = "") {
  if (origin) log(kind, detail);
}

const now = () => Math.round(performance.now() - origin);

function log(kind: string, detail = "") {
  ring.push({ t: now(), kind, detail });
  if (ring.length > RING) ring = ring.slice(-RING / 2);
}

/** Where a write came from when the code named no reason: the first frames of its stack outside this file. */
function caller(): string {
  const stack = new Error().stack?.split("\n").slice(1) ?? [];
  const outside = stack.filter((l) => !l.includes("scroll-log")).slice(0, 3);
  return outside
    .map((l) =>
      l
        .trim()
        .replace(/^at /, "")
        .replace(/\(?https?:\/\/[^/]+/, "")
        .slice(0, 80),
    )
    .join(" < ");
}

function lineOf(e: Entry) {
  return `${String(e.t).padStart(7)} ${e.kind.padEnd(10)} ${e.detail}`;
}

function report(): string {
  const env = [
    `ua ${navigator.userAgent}`,
    `tauri ${inDesktopApp()}`,
    `anchor ${typeof CSS !== "undefined" && CSS.supports?.("overflow-anchor", "auto")}`,
    `dpr ${window.devicePixelRatio} window ${window.innerWidth}x${window.innerHeight}`,
  ];
  const out = ["# scroll log", ...env, `jumps ${jumps.length}`, ""];
  for (const j of jumps) out.push(`## ${j.label} at ${j.at}`, ...j.lines, "");
  out.push("## last 3 s", ...ring.filter((e) => e.t > now() - 3000).map(lineOf));
  return out.join("\n");
}

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const done = document.execCommand("copy");
    area.remove();
    return done;
  }
}

function keep() {
  try {
    localStorage.setItem(`${STORE}.report`, report());
  } catch {
    /* full: the copy button still has it */
  }
}

function paintButton() {
  if (button) button.textContent = `scroll log · ${jumps.length}`;
}

function markJump(label: string) {
  pendingJumps.push({ at: now(), label });
}

/** A jump's lines are taken once the moments after it have passed too. */
function closeJumps() {
  const t = now();
  const ready = pendingJumps.filter((j) => t - j.at >= AFTER_MS);
  if (ready.length === 0) return;
  pendingJumps = pendingJumps.filter((j) => t - j.at < AFTER_MS);
  for (const j of ready) {
    const lines = ring.filter((e) => e.t >= j.at - BEFORE_MS && e.t <= j.at + AFTER_MS).map(lineOf);
    jumps.push({ at: j.at, label: j.label, lines });
  }
  if (jumps.length > JUMPS_KEPT) jumps = jumps.slice(-JUMPS_KEPT);
  paintButton();
  keep();
}

const scrollTopOf = Object.getOwnPropertyDescriptor(Element.prototype, "scrollTop");

/** Records `list` until the returned function is called. Call only when `scrollLogOn()`. */
export function attachScrollLog(list: HTMLElement): () => void {
  if (!scrollTopOf?.get || !scrollTopOf.set) return () => {};
  origin = performance.now();
  ring = [];
  jumps = [];
  pendingJumps = [];
  const get = scrollTopOf.get;
  const set = scrollTopOf.set;
  const top = () => get.call(list) as number;
  let lastGesture = -Infinity;
  const gesture = (name: string) => (e: Event) => {
    lastGesture = now();
    const extra =
      e instanceof WheelEvent ? ` dy=${Math.round(e.deltaY)}` : e instanceof KeyboardEvent ? ` ${e.key}` : "";
    log("gesture", `${name}${extra}`);
  };

  // Every write to its scroll position, with the reason the code gave or where it came from.
  Object.defineProperty(list, "scrollTop", {
    configurable: true,
    get: () => get.call(list),
    set: (v: number) => {
      log("write", `scrollTop ${Math.round(top())} -> ${Math.round(v)} ${why ?? caller()}`);
      set.call(list, v);
    },
  });
  const ownScrollTo = list.scrollTo.bind(list);
  list.scrollTo = ((...args: unknown[]) => {
    const o = args[0];
    const to =
      typeof o === "object" && o
        ? `${Math.round((o as ScrollToOptions).top ?? Number.NaN)} ${(o as ScrollToOptions).behavior ?? ""}`
        : String(args[1]);
    log("write", `scrollTo ${Math.round(top())} -> ${to} ${why ?? caller()}`);
    (ownScrollTo as (...a: unknown[]) => void)(...args);
  }) as typeof list.scrollTo;
  const ownIntoView = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = function (this: Element, arg?: boolean | ScrollIntoViewOptions) {
    if (list.contains(this)) log("write", `scrollIntoView ${JSON.stringify(arg ?? null)} ${why ?? caller()}`);
    ownIntoView.call(this, arg);
  };

  const listeners: [EventTarget, string, EventListener][] = [
    [list, "wheel", gesture("wheel")],
    [list, "touchstart", gesture("touch")],
    [list, "touchmove", gesture("touchmove")],
    [list, "pointerdown", gesture("pointer")],
    [window, "keydown", gesture("key")],
  ];
  let lastTop = top();
  const onScroll = () => {
    const t = top();
    const dy = Math.round(t - lastTop);
    lastTop = t;
    const quiet = now() - lastGesture > GESTURE_MS;
    log(
      "scroll",
      `top ${Math.round(t)} (${dy >= 0 ? "+" : ""}${dy}) end-gap ${Math.round(list.scrollHeight - t - list.clientHeight)}${quiet ? " NO-GESTURE" : ""}`,
    );
  };
  listeners.push([list, "scroll", onScroll]);
  const typing = (name: string) => (e: Event) => {
    const box = e.target instanceof HTMLTextAreaElement ? e.target : null;
    const data = (e as InputEvent | CompositionEvent).data;
    const kind = (e as InputEvent).inputType ?? "";
    log(
      "type",
      `${name} ${kind} ${data === undefined || data === null ? "" : JSON.stringify(data)} box ${box?.offsetHeight ?? "-"}`,
    );
  };
  for (const name of ["compositionstart", "compositionupdate", "compositionend", "beforeinput", "input"])
    listeners.push([document, name, typing(name)]);
  for (const [target, name, fn] of listeners) target.addEventListener(name, fn, { capture: true, passive: true });

  // Each frame: the list's size, content height and position, the composer's height, and where a row on screen stands.
  let frame = 0;
  let last = { st: top(), sh: list.scrollHeight, ch: list.clientHeight, box: -1 };
  let probe: { el: Element; y: number } | null = null;
  const rowAt = (y: number) => {
    const r = list.getBoundingClientRect();
    let hit = document.elementFromPoint(r.left + r.width / 2, y);
    while (hit && hit.parentElement !== list) hit = hit.parentElement;
    return hit;
  };
  const tick = () => {
    frame = requestAnimationFrame(tick);
    const st = top();
    const sh = list.scrollHeight;
    const ch = list.clientHeight;
    const active = document.activeElement;
    const box = active instanceof HTMLTextAreaElement ? active.offsetHeight : -1;
    if (st !== last.st || sh !== last.sh || ch !== last.ch || box !== last.box)
      log(
        "frame",
        `top ${Math.round(st)} content ${sh} view ${ch} end-gap ${Math.round(sh - st - ch)}${box >= 0 ? ` composer ${box}` : ""}`,
      );
    last = { st, sh, ch, box };
    // A row near the list's bottom edge (where a pinned conversation is read): did it move on screen?
    const r = list.getBoundingClientRect();
    const y = r.bottom - Math.min(60, r.height / 3);
    if (probe?.el.isConnected) {
      const moved = Math.round(probe.el.getBoundingClientRect().top - probe.y);
      if (Math.abs(moved) >= JUMP_PX) {
        const quiet = now() - lastGesture > GESTURE_MS;
        log("moved", `row on screen ${moved > 0 ? "+" : ""}${moved}px${quiet ? " NO-GESTURE" : ""}`);
        if (quiet) markJump(`jump ${moved > 0 ? "down" : "up"} ${Math.abs(moved)}px`);
      }
    }
    const row = rowAt(y);
    probe = row ? { el: row, y: row.getBoundingClientRect().top } : null;
    closeJumps();
  };
  frame = requestAnimationFrame(tick);

  button = document.createElement("button");
  button.type = "button";
  button.title = "Copy the scroll log (and mark: I saw a jump now)";
  Object.assign(button.style, {
    position: "fixed",
    left: "8px",
    bottom: "8px",
    zIndex: "2147483647",
    font: "11px ui-monospace, monospace",
    padding: "4px 8px",
    borderRadius: "6px",
    border: "1px solid rgba(0,0,0,.2)",
    background: "rgba(255,240,200,.95)",
    color: "#000",
    cursor: "pointer",
  });
  paintButton();
  button.addEventListener("click", () => {
    log("seen", "the person marked a jump");
    const text = report();
    keep();
    void copy(text).then((ok) => {
      if (button) button.textContent = ok ? "copied ✓" : "copy failed";
      setTimeout(paintButton, 1500);
    });
  });
  document.body.appendChild(button);
  log("start", `top ${Math.round(top())} content ${list.scrollHeight} view ${list.clientHeight}`);

  return () => {
    cancelAnimationFrame(frame);
    for (const [target, name, fn] of listeners) target.removeEventListener(name, fn, { capture: true });
    delete (list as { scrollTop?: number }).scrollTop;
    delete (list as { scrollTo?: unknown }).scrollTo;
    Element.prototype.scrollIntoView = ownIntoView;
    button?.remove();
    button = null;
    origin = 0;
  };
}
