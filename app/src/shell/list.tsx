import React, { useEffect, useRef } from "react";
import type { EffectMeta } from "../types";
import { cls, keyboardFocus } from "./controls";
import { ROW_TYPE, useDragStart, type Drag } from "./layers";

/**
 * The library of filters, by group. A click on a row (or Enter) shows that filter in place of what
 * is applied while one or none is (the way to look through them), adds it while two or more are (a
 * built stack is never thrown away by a click: main.tsx decides), or, if it is applied already,
 * selects its layer; its "+" (or the + key) always adds it; a row is dragged onto the layers or the
 * picture to add it there. Rows of applied filters are filled, the selected one more.
 */

const Plus: React.FC = () => (
  <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" focusable="false">
    <path d="M5 1v8M1 5h8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
  </svg>
);

export const EffectList: React.FC<{
  groups: readonly (readonly [string, string])[];
  all: number;
  visible: EffectMeta[];
  applied: ReadonlySet<string>;
  selected: string | null;
  filter: string;
  onFilter: (s: string) => void;
  onShow: (id: string) => void;
  onAdd: (id: string) => void;
  onDrag: (d: Drag | null) => void;
}> = ({ groups, all, visible, applied, selected, filter, onFilter, onShow, onAdd, onDrag }) => {
  const started = useDragStart(onDrag);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!selected) return;
    list.current?.querySelector(`[data-row="${CSS.escape(selected)}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [selected]);
  const known = new Set(groups.map((g) => g[0]));
  const sections: [string, string][] = [...groups.map(([l, t]) => [l, t] as [string, string])];
  // an effect of a letter no group has (should not happen): under its own letter, at the end
  for (const e of visible) if (!known.has(e.id[0]) && !sections.some((s) => s[0] === e.id[0])) sections.push([e.id[0], e.group]);

  return (
    <>
      <header className="list-head">
        <div className="list-title">
          <span className="list-label">Filters</span>
          <span className="list-count" data-count="">
            {filter.trim() ? `${visible.length} of ${all}` : all}
          </span>
        </div>
        <input
          className="bar search"
          type="search"
          placeholder="Search"
          value={filter}
          spellCheck={false}
          autoComplete="off"
          aria-label="Search the filters"
          data-filter=""
          onChange={(e) => onFilter(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape" && filter) {
              e.preventDefault();
              onFilter("");
            }
          }}
        />
      </header>
      <div className="list" ref={list}>
        {sections.map(([letter, title]) => {
          const rows = visible.filter((e) => e.id[0] === letter);
          if (!rows.length) return null;
          return (
            <section key={letter} className="group">
              <h2 className="group-title">
                <span className="group-letter">{letter}</span>
                <span className="group-name">{title}</span>
              </h2>
              {rows.map((e) => {
                const on = applied.has(e.id);
                const sel = e.id === selected;
                // the row: a container that is dragged and filled on hover, holding its main part
                // (a button: shows the filter, or selects its layer if it is applied) and, beside it, the "+"
                return (
                  <div
                    key={e.id}
                    className={cls("row", on && "is-applied", sel && "is-selected")}
                    draggable
                    onDragStart={(ev) => {
                      ev.dataTransfer.setData(ROW_TYPE, e.id);
                      ev.dataTransfer.setData("text/plain", e.id);
                      ev.dataTransfer.effectAllowed = "copy";
                      started({ kind: "row", id: e.id });
                    }}
                    onDragEnd={() => onDrag(null)}
                  >
                    <div
                      className="row-main"
                      role="button"
                      tabIndex={0}
                      aria-current={sel ? "true" : undefined}
                      data-row={e.id}
                      data-applied={on ? "" : undefined}
                      title={e.about}
                      onClick={() => onShow(e.id)}
                      onKeyDown={(ev) => {
                        if (ev.altKey || ev.metaKey || ev.ctrlKey) return;
                        if (ev.key === "Enter" || (ev.key === " " && keyboardFocus(ev.currentTarget))) {
                          // (Space: only with keyboard focus; focused by the mouse, Space plays and pauses)
                          ev.preventDefault();
                          if (!ev.repeat) onShow(e.id);
                        } else if (ev.key === "+" || ev.key === "=") {
                          ev.preventDefault();
                          onAdd(e.id);
                        }
                      }}
                    >
                      <span className="row-id">{e.id}</span>
                      <span className="row-name">{e.name}</span>
                    </div>
                    <button
                      type="button"
                      className="row-add"
                      tabIndex={-1}
                      data-add={e.id}
                      aria-label={`Add ${e.id} ${e.name} to the layers`}
                      title={on ? "Applied: select it" : "Add to the layers (or press +)"}
                      onClick={() => onAdd(e.id)}
                    >
                      <Plus />
                    </button>
                  </div>
                );
              })}
            </section>
          );
        })}
        {!visible.length ? <div className="list-none">{all ? "Nothing matches." : "No filters were built into this page."}</div> : null}
      </div>
    </>
  );
};
