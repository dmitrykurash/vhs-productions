import React, { useCallback, useEffect, useRef, useState } from "react";
import { explain, insert, move, nameOf, stackPlace, visualOrder, type Catalog, type Placed } from "../stack";
import { cls, keyboardFocus } from "./controls";
import type { Said } from "./upload";

/**
 * The layers: a panel at the top of the left column, above the library. Its head says LAYERS and how
 * many, with Reset (every layer back to its defaults, the picture from the start) and Clear. Under
 * it one row per applied filter, one under another, the first applied on top (the order of
 * application, LAYER_ORDER in stack.ts), and always, under them, the slot to drop more on. Rows of the
 * library are dragged onto the panel to add them where the marker shows, rows of the panel are
 * dragged up and down it to move them; the rules of a stack (stack.ts) decide where a drop really
 * lands, and the marker shows that place. At its foot, the page's one line of messages.
 */

/** The drag types of the page: a row of the library, a row of the layers. */
export const ROW_TYPE = "application/x-vhs-filter";
export const LAYER_TYPE = "application/x-vhs-layer";
export type Drag = { kind: "row" | "layer"; id: string };

const hasType = (e: React.DragEvent, t: string) => Array.from(e.dataTransfer?.types ?? []).includes(t);

/**
 * What a row's dragstart calls: the page is told of the drag in the next task, not in dragstart itself
 * (a change of the page there would be in the browser's picture of the row, or end the drag), and
 * not at all if the drag has ended by then. On a busy page (a filter being compiled) the browser can
 * hand over the drop and the dragend before that task: told late, the page would stay armed, or keep
 * a layer drawn as moving, after the drag. Nothing waits on being told: a drop reads what it carries.
 */
export const useDragStart = (onDrag: (d: Drag | null) => void) => {
  const live = useRef(onDrag);
  live.current = onDrag;
  const pending = useRef(0);
  useEffect(() => {
    const ended = () => {
      window.clearTimeout(pending.current);
      pending.current = 0;
    };
    window.addEventListener("drop", ended, true);
    window.addEventListener("dragend", ended, true);
    return () => {
      ended();
      window.removeEventListener("drop", ended, true);
      window.removeEventListener("dragend", ended, true);
    };
  }, []);
  return useCallback((d: Drag) => {
    window.clearTimeout(pending.current);
    pending.current = window.setTimeout(() => {
      pending.current = 0;
      live.current(d);
    }, 0);
  }, []);
};

const Cross: React.FC = () => (
  <svg width="8" height="8" viewBox="0 0 8 8" aria-hidden="true" focusable="false">
    <path d="M1 1l6 6M7 1L1 7" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
  </svg>
);

/** The keys that move up the layers (to one applied earlier) and down them. */
const UP = new Set(["ArrowUp", "ArrowLeft"]);
const DOWN = new Set(["ArrowDown", "ArrowRight"]);

export const LayersPanel: React.FC<{
  cat: Catalog;
  ids: string[];
  selected: string | null;
  idle: ReadonlySet<string>;
  /** What is being dragged on the page (set a moment after the drag starts), or null. */
  drag: Drag | null;
  /** A row of the library is held over the picture: it lands where an added filter lands by default. */
  overPicture: boolean;
  message: Said;
  /** A finger, no mouse: the slot says tap. */
  touch?: boolean;
  onSelect: (id: string) => void;
  onRemove: (id: string) => void;
  onClear: () => void;
  onReset: () => void;
  onAdd: (id: string, at?: number) => void;
  onMove: (id: string, at: number) => void;
  onDrag: (d: Drag | null) => void;
}> = ({ cat, ids, selected, idle, drag, overPicture, message, touch, onSelect, onRemove, onClear, onReset, onAdd, onMove, onDrag }) => {
  const root = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  /** The place asked for by the pointer (an insertion index into the stack without the dragged filter), while over the panel. */
  const [at, setAt] = useState<number | null>(null);
  /** The same, for the listeners below, which must read it at once (the render that draws it comes later). */
  const atNow = useRef<number | null>(null);
  const place = useCallback((a: number | null) => {
    if (atNow.current === a) return;
    atNow.current = a;
    setAt(a);
  }, []);
  const refocus = useRef(false);
  const started = useDragStart(onDrag);

  // the drag is over (dropped anywhere, or let go): the panel forgets it
  useEffect(() => {
    if (!drag) place(null);
  }, [drag]);
  // a place shown is forgotten when the drag ends anywhere, or goes on over something else (a node
  // taken away under the pointer gets no dragleave, so leaving is not counted). Listened for from the
  // start, not from the render that shows the place: no moment in which a dragover elsewhere is missed
  useEffect(() => {
    const forget = () => place(null);
    const over = (e: DragEvent) => {
      if (atNow.current !== null && root.current && !root.current.contains(e.target as Node)) place(null);
    };
    document.addEventListener("dragend", forget, true);
    document.addEventListener("drop", forget, true);
    document.addEventListener("dragover", over, true);
    return () => {
      document.removeEventListener("dragend", forget, true);
      document.removeEventListener("drop", forget, true);
      document.removeEventListener("dragover", over, true);
    };
  }, []);

  // a layer taken out from the keyboard: the focus goes to the layer now selected, or to the panel
  useEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    const next = selected ? root.current?.querySelector<HTMLElement>(`[data-layer="${CSS.escape(selected)}"]`) : null;
    (next ?? root.current)?.focus({ preventScroll: true });
  }, [ids, selected]);

  const moving = drag?.kind === "layer" ? drag.id : null;
  const others = moving ? ids.filter((x) => x !== moving) : ids;
  /** Where the pointer asks for: the rows (other than the one moved, `skip`) whose middle lies above it. */
  const placeAt = (y: number, skip: string | null = moving) => {
    const els = Array.from(list.current?.querySelectorAll<HTMLElement>(".layer") ?? []).filter((el) => el.querySelector<HTMLElement>("[data-layer]")?.dataset.layer !== skip);
    let before = 0;
    for (const el of els) {
      const r = el.getBoundingClientRect();
      if (y > r.top + r.height / 2) before++;
    }
    return stackPlace(before, skip ? ids.filter((x) => x !== skip).length : ids.length);
  };

  // what a drop would do now: over the panel, at the place asked for; over the picture, at the end
  let preview: Placed | null = null;
  if (drag && (at !== null || (overPicture && drag.kind === "row"))) {
    preview = drag.kind === "row" ? insert(cat, ids, drag.id, at ?? ids.length) : move(cat, ids, drag.id, at ?? others.length);
  }
  const refused = Boolean(preview && preview.at < 0);
  const lands = preview && preview.changed ? preview.at : null;
  const said = preview?.why
    ? explain(cat, preview.why, preview.ids)
    : preview && drag?.kind === "row" && !preview.changed && preview.at >= 0
      ? `${nameOf(cat, preview.id)} is applied already: dropping it selects it.`
      : "";

  const takes = (e: React.DragEvent) => Boolean(drag) || hasType(e, ROW_TYPE) || hasType(e, LAYER_TYPE);
  const carried = (e: React.DragEvent): Drag | null => {
    const layer = e.dataTransfer.getData(LAYER_TYPE);
    if (layer && cat.byId.has(layer)) return { kind: "layer", id: layer };
    const row = e.dataTransfer.getData(ROW_TYPE) || (drag ? "" : e.dataTransfer.getData("text/plain").trim());
    if (row && cat.byId.has(row)) return { kind: "row", id: row };
    return drag;
  };

  // the rows from the top. The marker of where a drop lands is drawn by the row it lands before (or
  // after the last one), in the gap beside it, so the rows never move under the pointer
  const shown = visualOrder(ids).filter((id) => cat.byId.has(id));
  const markerAt = lands === null ? null : stackPlace(lands, others.length);
  const still = shown.filter((id) => id !== moving);
  const markBefore = markerAt !== null && markerAt < still.length ? still[markerAt] : null;
  const markAfter = markerAt !== null && markerAt >= still.length ? (still[still.length - 1] ?? null) : null;
  const markHint = markerAt !== null && !still.length;

  const rows = shown.map((id) => {
    const e = cat.byId.get(id)!;
    const isSelected = id === selected;
    const isIdle = idle.has(id);
    // the row: a container that is dragged and filled on hover, holding its main part (a button:
    // selects it) and, beside it, the "×"
    return (
      <div
        key={id}
        className={cls("layer", isSelected && "is-selected", isIdle && "is-idle", id === moving && "is-moving", id === markBefore && "has-marker-before", id === markAfter && "has-marker-after")}
        draggable
        onDragStart={(ev) => {
          ev.dataTransfer.setData(LAYER_TYPE, id);
          ev.dataTransfer.setData("text/plain", id);
          ev.dataTransfer.effectAllowed = "move";
          // a moment later (once the browser has its picture of the row as it is), if still dragged
          started({ kind: "layer", id });
        }}
        onDragEnd={() => onDrag(null)}
      >
        <div
          className="layer-main"
          role="button"
          tabIndex={0}
          aria-pressed={isSelected}
          data-layer={id}
          data-selected={isSelected ? "" : undefined}
          data-idle={isIdle ? "" : undefined}
          title={`${e.id} ${e.name}${isIdle ? ": it does nothing at the moment, a filter after it replaces everything it sets" : ""}`}
          onClick={() => onSelect(id)}
          onKeyDown={(ev) => {
            if (ev.altKey || ev.metaKey || ev.ctrlKey) {
              // Alt and an arrow: move it one place up or down the layers
              if (ev.altKey && (UP.has(ev.key) || DOWN.has(ev.key))) {
                ev.preventDefault();
                const v = visualOrder(ids).indexOf(id);
                const rest = ids.filter((x) => x !== id);
                const to = Math.max(0, Math.min(rest.length, v + (UP.has(ev.key) ? -1 : 1)));
                onMove(id, stackPlace(to, rest.length));
              }
              return;
            }
            if (ev.key === "Delete" || ev.key === "Backspace") {
              ev.preventDefault();
              refocus.current = true;
              onRemove(id);
            } else if (ev.key === "Enter" || (ev.key === " " && keyboardFocus(ev.currentTarget))) {
              // (Space: only with keyboard focus; focused by the mouse, Space plays and pauses)
              ev.preventDefault();
              onSelect(id);
            } else if (UP.has(ev.key) || DOWN.has(ev.key)) {
              ev.preventDefault();
              const all = Array.from(list.current?.querySelectorAll<HTMLElement>("[data-layer]") ?? []);
              const i = all.findIndex((el) => el.dataset.layer === id);
              all[Math.max(0, Math.min(all.length - 1, i + (UP.has(ev.key) ? -1 : 1)))]?.focus();
            }
          }}
        >
          <span className="layer-id">{e.id}</span>
          <span className="layer-name">{e.name}</span>
        </div>
        <button type="button" className="layer-remove" tabIndex={-1} aria-label={`Remove ${e.id} ${e.name}`} title="Remove" data-remove={id} onClick={() => onRemove(id)}>
          <Cross />
        </button>
      </div>
    );
  });

  /** Outside the panel's box: the pointer has left it (a dragleave between its own children is not). */
  const left = (e: React.DragEvent) => {
    const r = e.currentTarget.getBoundingClientRect();
    return e.clientX <= r.left || e.clientX >= r.right || e.clientY <= r.top || e.clientY >= r.bottom;
  };

  return (
    <section
      ref={root}
      className={cls("panel", "panel-layers", drag && "is-armed", (at !== null || (overPicture && drag?.kind === "row")) && "is-over", refused && "is-refusing")}
      tabIndex={-1}
      data-stack=""
      aria-label="Layers: the applied filters, the first applied on top"
      onDragEnter={(e) => {
        if (takes(e)) e.preventDefault();
      }}
      onDragOver={(e) => {
        if (!takes(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = moving || hasType(e, LAYER_TYPE) ? "move" : "copy";
        place(placeAt(e.clientY));
      }}
      onDragLeave={(e) => {
        if (left(e)) place(null);
      }}
      onDrop={(e) => {
        place(null);
        if (!takes(e)) return;
        e.preventDefault();
        const what = carried(e);
        // (the layer carried, not only the one the page has been told of: a drop can come first)
        const a = placeAt(e.clientY, what?.kind === "layer" ? what.id : null);
        onDrag(null);
        if (!what) return;
        if (what.kind === "layer") onMove(what.id, a);
        else onAdd(what.id, a);
      }}
    >
      <header className="layers-head">
        <div className="list-title">
          <span className="list-label">Layers</span>
          <span className="list-count" data-layers-count="">
            {shown.length}
          </span>
        </div>
        <div className="layers-actions">
          <button type="button" className="text-button" data-reset="" onClick={onReset} title="Every layer back to its defaults, and the picture from the start">
            Reset
          </button>
          <button type="button" className="text-button" data-clear="" disabled={!ids.length} onClick={onClear} title="Take every filter off">
            Clear
          </button>
        </div>
      </header>
      <div ref={list} className="layers-rows">
        {rows}
        <div className={cls("stack-hint", markHint && "has-marker-before")}>
          {touch ? (ids.length ? "Tap + to add more filters" : "Tap + to add filters") : ids.length ? "Drop more filters to apply" : "Drop filters to apply"}
        </div>
      </div>
      <div className="stack-message" data-stack-message="" aria-live="polite">
        {drag && said ? (
          said
        ) : (
          <>
            {message.head ? <span className="message-head">{message.head}</span> : null}
            {message.head && message.text ? " " : null}
            {message.text ?? null}
          </>
        )}
      </div>
    </section>
  );
};
