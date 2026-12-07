import React, { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { atFraction, ends, fraction, showValue, snap, stepped, type RangeDef } from "../stack";

/**
 * The controls of the shell. Every one is a bar of the same height, radius and padding (style.css:
 * .bar), with its label at the left inside it: a slider, a dropdown, a switch, a button. Nothing is
 * drawn as a line: fills only.
 */

export type DataAttrs = { [k: `data-${string}`]: string | undefined };
export const cls = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(" ");

/**
 * How the focus last arrived, recorded as it arrives (focusin): after a key (Tab, the arrows, Enter)
 * or after a press of a pointer, which also ends it. A key pressed later on an element the mouse focused (Space, say)
 * does not make it keyboard focus here, as it can for :focus-visible in Chrome, which marks the
 * focused element the moment any key is pressed.
 */
let lastInput: "pointer" | "keyboard" = "pointer";
let keyFocused: EventTarget | null = null;
if (typeof document !== "undefined") {
  const MODIFIERS = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock", "Fn"]);
  // a press of a pointer ends keyboard focus, wherever it lands (on the focused control too, where
  // no focusin follows): the record does not wait for the browser's :focus-visible to change
  document.addEventListener(
    "pointerdown",
    () => {
      lastInput = "pointer";
      keyFocused = null;
    },
    true,
  );
  document.addEventListener(
    "keydown",
    (e) => {
      if (!MODIFIERS.has(e.key)) lastInput = "keyboard";
    },
    true,
  );
  document.addEventListener("focusin", (e) => (keyFocused = lastInput === "keyboard" ? e.target : null), true);
}
/** Whether an element has keyboard focus: it was focused from the keyboard, and the browser shows it (:focus-visible). */
export const keyboardFocus = (el: Element | null | undefined) => {
  if (!el || el !== keyFocused) return false;
  try {
    return el.matches(":focus-visible");
  } catch {
    return true;
  }
};
/**
 * Focus given from a pointer: what had focus is let go first. A script's focus is drawn as keyboard
 * focus when the element focused before it was (a text field always is), so without this the focus
 * fill would follow the mouse after any typing.
 */
export const focusFromPointer = (el: HTMLElement | null | undefined) => {
  const was = document.activeElement as HTMLElement | null;
  if (was && was !== document.body && typeof was.blur === "function") was.blur();
  el?.focus({ preventScroll: true });
};

/** The slider's inner geometry (style.css .slider-fill and .slider-handle must agree): the handle's width and its space to the bar's ends. */
const HANDLE = 3;
const INSET = 6;

/**
 * A range as a bar: the label at the left inside it, the value at the right, the part up to the
 * value filled lighter, a short vertical handle at the edge of that fill. Press anywhere on it and
 * drag sideways; arrows move it a step (Shift: ten), Home and End to the ends, a double click puts the
 * default back. A click on the value (or Enter) turns it into a field for typing a number: what is
 * typed is held as a draft and handed on only while it is a number inside the range; Enter or leaving
 * the field takes it clamped and on the steps, Escape puts back the value from before.
 */
export const Slider: React.FC<{ p: RangeDef; value: number; onChange: (v: number) => void }> = ({ p, value, onChange }) => {
  const bar = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const live = useRef({ value, onChange });
  live.current = { value, onChange };
  const press = useRef<{ id: number; x: number; moved: boolean; onValue: boolean } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  /** The value when typing began (for Escape); null when not typing. Read by the handlers, which may run before React has drawn. */
  const editing = useRef<number | null>(null);
  const [lo, hi] = ends(p);
  const f = fraction(p, value);

  const set = (v: number) => {
    if (Number.isFinite(v) && v !== live.current.value) live.current.onChange(v);
  };
  const valueAt = (clientX: number) => {
    const r = bar.current?.getBoundingClientRect();
    if (!r) return live.current.value;
    const track = r.width - 2 * INSET - HANDLE;
    return atFraction(p, track > 0 ? (clientX - r.left - INSET - HANDLE / 2) / track : 0);
  };
  const sliding = (on: boolean) => {
    setDragging(on);
    document.documentElement.classList.toggle("is-sliding", on);
  };
  useEffect(() => () => document.documentElement.classList.remove("is-sliding"), []);

  const startTyping = () => {
    editing.current = live.current.value;
    setDraft(showValue(p, live.current.value));
  };
  /** `refocus`: Enter or Escape (the focus goes back to the bar); leaving the field lets the focus go where it was going. */
  const stopTyping = (how: "take" | "cancel", refocus: boolean) => {
    const before = editing.current;
    if (before === null) return;
    editing.current = null;
    const text = input.current?.value ?? "";
    setDraft(null);
    if (how === "cancel") set(before);
    else {
      const n = text.trim() === "" ? NaN : Number(text);
      if (Number.isFinite(n)) set(snap(p, n));
      else if (live.current.value !== before) set(before);
    }
    if (refocus) bar.current?.focus({ preventScroll: true });
  };
  useLayoutEffect(() => {
    if (draft !== null && document.activeElement !== input.current) {
      input.current?.focus({ preventScroll: true });
      input.current?.select();
    }
  }, [draft !== null]);

  return (
    <div
      ref={bar}
      className={cls("bar", "slider", dragging && "is-dragging", draft !== null && "is-typing")}
      role="slider"
      tabIndex={0}
      aria-label={p.label}
      aria-valuemin={lo}
      aria-valuemax={hi}
      aria-valuenow={value}
      aria-valuetext={showValue(p, value)}
      title={p.hint}
      data-param={p.key}
      data-kind="range"
      onPointerDown={(e) => {
        if (editing.current !== null || e.button !== 0) return;
        e.preventDefault();
        focusFromPointer(bar.current);
        e.currentTarget.setPointerCapture?.(e.pointerId);
        const onValue = Boolean((e.target as HTMLElement).closest?.("[data-value]"));
        press.current = { id: e.pointerId, x: e.clientX, moved: false, onValue };
        sliding(true);
        // a press on the value waits: a click there is for typing, a drag from there sets it
        if (!onValue) set(valueAt(e.clientX));
      }}
      onPointerMove={(e) => {
        const pr = press.current;
        if (!pr || pr.id !== e.pointerId) return;
        if (!pr.moved && Math.abs(e.clientX - pr.x) < 3) return;
        pr.moved = true;
        set(valueAt(e.clientX));
      }}
      onPointerUp={(e) => {
        const pr = press.current;
        if (!pr || pr.id !== e.pointerId) return;
        press.current = null;
        sliding(false);
        if (!pr.moved && pr.onValue) startTyping();
      }}
      onPointerCancel={() => {
        press.current = null;
        sliding(false);
      }}
      onLostPointerCapture={() => {
        if (!press.current) return;
        press.current = null;
        sliding(false);
      }}
      onDoubleClick={(e) => {
        if (editing.current !== null || (e.target as HTMLElement).closest?.("input")) return;
        set(snap(p, p.value));
      }}
      onKeyDown={(e) => {
        if (editing.current !== null || e.altKey || e.metaKey || e.ctrlKey) return;
        const v = live.current.value;
        const n = e.shiftKey ? 10 : 1;
        let next: number;
        switch (e.key) {
          case "ArrowLeft":
          case "ArrowDown":
            next = stepped(p, v, -n);
            break;
          case "ArrowRight":
          case "ArrowUp":
            next = stepped(p, v, n);
            break;
          case "PageDown":
            next = stepped(p, v, -10);
            break;
          case "PageUp":
            next = stepped(p, v, 10);
            break;
          case "Home":
            next = lo;
            break;
          case "End":
            next = hi;
            break;
          case "Enter":
            e.preventDefault();
            startTyping();
            return;
          case " ":
            // with keyboard focus Space keeps its own meaning here, which is none (and no scrolling);
            // focused by the mouse, it is left to the page (play and pause)
            if (keyboardFocus(e.currentTarget)) e.preventDefault();
            return;
          default:
            return;
        }
        e.preventDefault();
        e.stopPropagation();
        set(snap(p, next));
      }}
    >
      <span className="slider-fill" style={{ width: `calc(${f} * (100% - ${2 * INSET + HANDLE}px) + ${2 * INSET + HANDLE}px)` }} aria-hidden="true" />
      <span className="slider-handle" style={{ left: `calc(${f} * (100% - ${2 * INSET + HANDLE}px) + ${INSET}px)` }} aria-hidden="true" />
      <span className="bar-label">{p.label}</span>
      {draft === null ? (
        <span className="bar-value slider-value" data-value="">
          {showValue(p, value)}
        </span>
      ) : (
        <input
          ref={input}
          className="slider-input"
          type="text"
          inputMode="decimal"
          spellCheck={false}
          autoComplete="off"
          value={draft}
          aria-label={`${p.label}, value`}
          onChange={(e) => {
            const text = e.target.value;
            setDraft(text);
            const n = text.trim() === "" ? NaN : Number(text);
            if (Number.isFinite(n) && n >= lo && n <= hi) set(n);
          }}
          onBlur={() => stopTyping("take", false)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Enter") {
              e.preventDefault();
              stopTyping("take", true);
            } else if (e.key === "Escape") {
              e.preventDefault();
              stopTyping("cancel", true);
            }
          }}
          onPointerDown={(e) => e.stopPropagation()}
        />
      )}
    </div>
  );
};

/** The chevron of a dropdown: drawn in its own box with no room around it, so the space to the bar's edge is the bar's padding. */
const Chevron: React.FC = () => (
  <svg className="chevron" width="10" height="6" viewBox="0 0 10 6" aria-hidden="true" focusable="false">
    <path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export type Choice = {
  value: string;
  label: string;
  disabled?: boolean;
};

/**
 * A choice as a bar: the label at the left, the current choice at the right, a chevron at the far
 * right. It opens inside the interface: the options come directly under the bar, in the flow,
 * pushing down what is below (in the top bar they float over the page instead: style.css). It
 * closes on choosing, on Escape, and on a click anywhere else
 * (after the click has landed: closing on the press would move what is below it in the middle of
 * the click). Enter, Space or the arrows open it; up and down move; Enter chooses. The focus goes
 * back to the bar only when it was used from the keyboard.
 */
export const Dropdown: React.FC<{
  label: string;
  value: string;
  choices: Choice[];
  onChange: (v: string) => void;
  title?: string;
  data?: DataAttrs;
  disabled?: boolean;
}> = ({ label, value, choices, onChange, title, data, disabled }) => {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const uid = useId();
  /** How it was opened: from a pointer, the list takes the focus without being drawn as keyboard focus. */
  const opener = useRef<"pointer" | "keyboard">("keyboard");
  const current = choices.find((c) => c.value === value);
  const usable = (i: number) => i >= 0 && i < choices.length && !choices[i].disabled;

  const show = () => {
    const i = choices.findIndex((c) => c.value === value);
    setActive(usable(i) ? i : choices.findIndex((c) => !c.disabled));
    setOpen(true);
  };
  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) button.current?.focus({ preventScroll: true });
  };
  const choose = (i: number, byKeyboard: boolean) => {
    if (!usable(i)) return;
    close(byKeyboard);
    if (choices[i].value !== value) onChange(choices[i].value);
  };
  const step = (from: number, by: number) => {
    for (let i = from + by; i >= 0 && i < choices.length; i += by) if (usable(i)) return i;
    return from;
  };

  // a click anywhere else closes it, once it has landed: the click is not stopped, it does its own work
  // (a click on another dropdown's bar closes this one and opens that one)
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) close(false);
    };
    document.addEventListener("click", away, true);
    return () => document.removeEventListener("click", away, true);
  }, [open]);
  // opened: the keys go to the list, and the list is brought into view in its panel
  useLayoutEffect(() => {
    if (!open) return;
    if (opener.current === "pointer") focusFromPointer(list.current);
    else list.current?.focus({ preventScroll: true });
    list.current?.scrollIntoView?.({ block: "nearest" });
  }, [open]);
  useLayoutEffect(() => {
    if (!open || active < 0) return;
    list.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [open, active]);

  return (
    <div ref={root} className={cls("dropdown", open && "is-open")} {...data}>
      <button
        ref={button}
        type="button"
        className="bar dropdown-bar"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? `${uid}-list` : undefined}
        title={title ?? (current ? current.label : undefined)}
        onClick={(e) => {
          // (a click made by Enter or Space has no count of presses: detail 0)
          const byKeyboard = e.detail === 0;
          if (open) return close(byKeyboard);
          opener.current = byKeyboard ? "keyboard" : "pointer";
          show();
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            e.stopPropagation();
            opener.current = "keyboard";
            if (!open) show();
          }
        }}
      >
        <span className="bar-label">{label}</span>
        <span className="bar-value">{current ? current.label : value}</span>
        <Chevron />
      </button>
      {open ? (
        <div className="dropdown-drop">
          <div
            ref={list}
            id={`${uid}-list`}
            className="dropdown-list"
            role="listbox"
            tabIndex={-1}
            aria-label={label}
            aria-activedescendant={active >= 0 ? `${uid}-${active}` : undefined}
            onKeyDown={(e) => {
              if (e.altKey || e.metaKey || e.ctrlKey) return;
              const k = e.key;
              if (k === "ArrowDown" || k === "ArrowUp") setActive((a) => step(a, k === "ArrowDown" ? 1 : -1));
              else if (k === "Home") setActive(step(-1, 1));
              else if (k === "End") setActive(step(choices.length, -1));
              else if (k === "Enter" || k === " ") choose(active, true);
              else if (k === "Escape") close(true);
              else if (k === "Tab") {
                close(true);
                return;
              } else if (k.length === 1 && /\S/.test(k)) {
                // a letter: the next option that starts with it
                const l = k.toLowerCase();
                const n = choices.length;
                for (let d = 1; d <= n; d++) {
                  const i = (active + d + n) % n;
                  if (usable(i) && choices[i].label.toLowerCase().startsWith(l)) {
                    setActive(i);
                    break;
                  }
                }
              } else return;
              e.preventDefault();
              e.stopPropagation();
            }}
          >
            {choices.map((c, i) => (
              <div
                key={c.value}
                id={`${uid}-${i}`}
                className={cls("dropdown-option", i === active && "is-active", c.value === value && "is-current", c.disabled && "is-disabled")}
                role="option"
                aria-selected={c.value === value}
                aria-disabled={c.disabled || undefined}
                data-option={c.value}
                data-index={i}
                onPointerMove={() => usable(i) && i !== active && setActive(i)}
                onClick={(e) => choose(i, e.detail === 0)}
              >
                <span className="dropdown-text">{c.label}</span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
};

/** A switch as a bar: the label, and a small pill switch at the right. */
export const Switch: React.FC<{ label: string; on: boolean; onChange: (v: boolean) => void; title?: string; data?: DataAttrs }> = ({ label, on, onChange, title, data }) => (
  <button type="button" role="switch" aria-checked={on} className={cls("bar", "switch", on && "is-on")} title={title} onClick={() => onChange(!on)} {...data}>
    <span className="bar-label">{label}</span>
    <span className="switch-track" aria-hidden="true">
      <span className="switch-knob" />
    </span>
  </button>
);

/** A button as a bar, its words in the middle. `primary`: the light one (one to a place: Export, Render, Download). */
export const BarButton: React.FC<{
  children: React.ReactNode;
  onClick: () => void;
  title?: string;
  disabled?: boolean;
  data?: DataAttrs;
  className?: string;
  primary?: boolean;
  pressed?: boolean;
  /** What a screen reader says, where the words shown are short. */
  label?: string;
}> = ({ children, onClick, title, disabled, data, className, primary, pressed, label }) => (
  <button
    type="button"
    className={cls("bar", "bar-button", primary && "is-primary", pressed && "is-pressed", className)}
    onClick={onClick}
    title={title}
    aria-label={label}
    disabled={disabled}
    aria-pressed={pressed === undefined ? undefined : pressed}
    {...data}
  >
    {children}
  </button>
);

/** How far something has gone, as a bar: the part done filled light. */
export const Progress: React.FC<{ value: number; label: string; data?: DataAttrs }> = ({ value, label, data }) => {
  const v = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
  return (
    <div className="progress" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v * 100)} {...data}>
      <span className="progress-fill" style={{ width: `${(v * 100).toFixed(2)}%` }} />
    </div>
  );
};

/**
 * A stretch of time as a bar: the label at the left, "0:02.0 – 0:06.0" at the right, the stretch
 * filled lighter between two vertical handles. A press moves the nearer handle there and drags it;
 * each handle takes the keys as a slider does (the arrows a step, Shift ten, Home and End as far as
 * it can go). The stretch is never shorter than `least` nor longer than `most`; values on `step`.
 */
export const Stretch: React.FC<{
  label: string;
  /** The footage's length, seconds. */
  length: number;
  from: number;
  to: number;
  most: number;
  least: number;
  step: number;
  show: (s: number) => string;
  onChange: (from: number, to: number) => void;
  data?: DataAttrs;
}> = ({ label, length, from, to, most, least, step, show, onChange, data }) => {
  const bar = useRef<HTMLDivElement>(null);
  const live = useRef({ from, to, onChange });
  live.current = { from, to, onChange };
  const held = useRef<{ id: number; which: "from" | "to" } | null>(null);
  const [dragging, setDragging] = useState<"from" | "to" | null>(null);
  const L = Math.max(least, length);
  const on = (v: number) => Math.round(v / step) * step;
  const round = (v: number) => Number(v.toFixed(6));
  /** One end set, the other kept, both inside the rules. */
  const put = (which: "from" | "to", v: number) => {
    const { from: f, to: t } = live.current;
    let nf = f,
      nt = t;
    if (which === "from") nf = Math.min(t - least, Math.max(0, Math.max(t - most, on(v))));
    else nt = Math.max(f + least, Math.min(L, Math.min(f + most, on(v))));
    nf = round(Math.max(0, nf));
    nt = round(Math.min(L, nt));
    if (nf !== f || nt !== t) live.current.onChange(nf, nt);
  };
  const at = (clientX: number) => {
    const r = bar.current?.getBoundingClientRect();
    if (!r || r.width <= 2 * INSET + HANDLE) return 0;
    return ((clientX - r.left - INSET - HANDLE / 2) / (r.width - 2 * INSET - HANDLE)) * L;
  };
  const pos = (v: number) => `calc(${Math.max(0, Math.min(1, v / L))} * (100% - ${2 * INSET + HANDLE}px) + ${INSET}px)`;
  const key = (which: "from" | "to") => (e: React.KeyboardEvent) => {
    if (e.altKey || e.metaKey || e.ctrlKey) return;
    const v = which === "from" ? live.current.from : live.current.to;
    const n = e.shiftKey ? 10 : 1;
    let next: number | null = null;
    if (e.key === "ArrowLeft" || e.key === "ArrowDown") next = v - n * step;
    else if (e.key === "ArrowRight" || e.key === "ArrowUp") next = v + n * step;
    else if (e.key === "PageDown") next = v - 10 * step;
    else if (e.key === "PageUp") next = v + 10 * step;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = L;
    if (next === null) return;
    e.preventDefault();
    e.stopPropagation();
    put(which, next);
  };
  const handle = (which: "from" | "to") => (
    <span
      className={cls("stretch-handle", dragging === which && "is-dragging")}
      role="slider"
      tabIndex={0}
      aria-label={`${label}, ${which === "from" ? "start" : "end"}`}
      aria-valuemin={0}
      aria-valuemax={L}
      aria-valuenow={which === "from" ? from : to}
      aria-valuetext={show(which === "from" ? from : to)}
      data-stretch={which}
      style={{ left: pos(which === "from" ? from : to) }}
      onKeyDown={key(which)}
    />
  );
  return (
    <div
      ref={bar}
      className={cls("bar", "stretch", dragging && "is-dragging")}
      role="group"
      aria-label={label}
      {...data}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const v = at(e.clientX);
        const { from: f, to: t } = live.current;
        const which = Math.abs(v - f) <= Math.abs(v - t) && !(v > t) ? "from" : "to";
        focusFromPointer(bar.current?.querySelector<HTMLElement>(`[data-stretch="${which}"]`));
        e.currentTarget.setPointerCapture?.(e.pointerId);
        held.current = { id: e.pointerId, which };
        setDragging(which);
        document.documentElement.classList.add("is-sliding");
        put(which, v);
      }}
      onPointerMove={(e) => {
        const h = held.current;
        if (!h || h.id !== e.pointerId) return;
        put(h.which, at(e.clientX));
      }}
      onPointerUp={(e) => {
        if (held.current?.id !== e.pointerId) return;
        held.current = null;
        setDragging(null);
        document.documentElement.classList.remove("is-sliding");
      }}
      onPointerCancel={() => {
        held.current = null;
        setDragging(null);
        document.documentElement.classList.remove("is-sliding");
      }}
    >
      <span className="stretch-fill" style={{ left: pos(from), right: `calc(100% - ${pos(to)} - ${HANDLE}px)` }} aria-hidden="true" />
      {handle("from")}
      {handle("to")}
      <span className="bar-label">{label}</span>
      <span className="bar-value stretch-value" data-value="">
        {show(from)} – {show(to)}
      </span>
    </div>
  );
};
