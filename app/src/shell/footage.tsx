import React, { useState } from "react";
import type { FootageDef } from "../types";
import { cls } from "./controls";

/**
 * The footage to show the filters on, chosen from thumbnails: one grid, four across, the pictures
 * only (no names on screen; each tile's label is its aria-label). The visitor's video, when there is
 * one, is the first tile (with a × to take it off); when there is none, the first cell is Upload
 * video. Tiles the applied filters cannot use are dimmed and cannot be chosen (they stay in place, so
 * the grid never jumps). A radio group: a click, or Enter or Space on a tile with keyboard focus,
 * chooses it; the arrows move among the tiles that can be chosen (left and right along them, up and
 * down to the nearest tile of the row above or below).
 *
 * Folded, the grid is one row: the first cell, the chosen tile, and the next ones to fill it.
 *
 * The pictures of the site's footage are small frames of it (app/thumbs.mjs makes them), at
 * thumbs/<id>.jpg; until one has come (or if it cannot), its tile is a plain filled block. The
 * visitor's tile shows the video itself, paused near its start.
 */
const ACROSS = 4;

const Chevron: React.FC = () => (
  <svg className="chevron" width="10" height="6" viewBox="0 0 10 6" aria-hidden="true" focusable="false">
    <path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
const Plus: React.FC = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" focusable="false">
    <path d="M6 1.5v9M1.5 6h9" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
  </svg>
);
const Cross: React.FC = () => (
  <svg width="8" height="8" viewBox="0 0 8 8" aria-hidden="true" focusable="false">
    <path d="M1 1l6 6M7 1L1 7" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
  </svg>
);

export const FootagePicker: React.FC<{
  /** Every piece of footage, the visitor's video first. */
  all: FootageDef[];
  /** The ids the applied filters can be shown on (empty: none). */
  allowed: ReadonlySet<string>;
  /** Why none can be chosen, when none can. */
  why: string;
  value: string;
  onChange: (id: string) => void;
  reading: boolean;
  onUpload: () => void;
  onRemove: () => void;
  folded: boolean;
  onFold: (folded: boolean) => void;
  /** Uploading is not possible now (an export runs). */
  blocked?: boolean;
}> = ({ all, allowed, why, value, onChange, reading, onUpload, onRemove, folded, onFold, blocked }) => {
  const hasUpload = all.some((f) => f.kind === "upload");
  const usable = (f: FootageDef) => allowed.has(f.id);
  const current = all.find((f) => f.id === value && usable(f));
  // with no chosen tile among them, the first that can be chosen takes the focus from Tab
  const focusable = current ? current.id : all.find(usable)?.id;
  const cells = all.length + (hasUpload ? 0 : 1);

  // folded: the first cell, the chosen tile, then the others in order, ACROSS in all
  const shown = new Set<string>();
  if (folded) {
    const room = ACROSS - (hasUpload ? 0 : 1);
    if (hasUpload) shown.add(all[0].id);
    if (current) shown.add(current.id);
    for (const f of all) {
      if (shown.size >= room) break;
      shown.add(f.id);
    }
  }
  const visible = (f: FootageDef) => !folded || shown.has(f.id);

  /** The arrows: to the next or previous tile that can be chosen, or to the nearest one of the next or previous row. */
  const move = (from: HTMLElement, key: string) => {
    const root = from.closest<HTMLElement>("[data-footage]");
    const tiles = Array.from(root?.querySelectorAll<HTMLElement>("[data-footage-option]") ?? []).filter((el) => el.getAttribute("aria-disabled") !== "true" && !el.classList.contains("is-hidden"));
    const i = tiles.indexOf(from);
    if (i < 0) return;
    let to: HTMLElement | undefined;
    if (key === "ArrowLeft" || key === "ArrowRight") to = tiles[i + (key === "ArrowLeft" ? -1 : 1)];
    else if (key === "Home") to = tiles[0];
    else if (key === "End") to = tiles[tiles.length - 1];
    else {
      const a = from.getBoundingClientRect();
      const down = key === "ArrowDown";
      // the nearest row in that direction, then the tile in it nearest across
      let best: { el: HTMLElement; dy: number; dx: number } | null = null;
      for (const el of tiles) {
        const b = el.getBoundingClientRect();
        const dy = down ? b.top - a.top : a.top - b.top;
        if (dy <= 1) continue;
        const dx = Math.abs(b.left + b.width / 2 - (a.left + a.width / 2));
        if (!best || dy < best.dy - 1 || (Math.abs(dy - best.dy) <= 1 && dx < best.dx)) best = { el, dy, dx };
      }
      to = best?.el;
    }
    to?.focus();
  };

  return (
    <div className="footage" data-footage={value}>
      <div className="footage-head">
        <span className="footage-label" id="footage-label">
          Footage
        </span>
        <button type="button" className={cls("footage-fold", !folded && "is-open")} aria-expanded={!folded} data-footage-fold={folded ? "folded" : "open"} onClick={() => onFold(!folded)}>
          <span>{folded ? `All ${cells}` : "Fewer"}</span>
          <Chevron />
        </button>
      </div>
      {why ? (
        <p className="footage-why" data-footage-why="">
          {why}
        </p>
      ) : null}
      <div className="footage-tiles" role="radiogroup" aria-labelledby="footage-label">
        {!hasUpload ? (
          <button
            type="button"
            className={cls("footage-upload", reading && "is-reading")}
            data-upload-tile=""
            disabled={blocked || reading}
            onClick={onUpload}
            aria-label={reading ? "Reading your video" : "Upload a video"}
            title="Choose a video file, or drop one anywhere on the page"
          >
            {reading ? null : <Plus />}
            <span className="footage-upload-text">{reading ? "Reading…" : "Upload"}</span>
          </button>
        ) : null}
        {all.map((f) => {
          const tile = (
            <Tile
              key={f.id}
              f={f}
              on={f.id === value && usable(f)}
              disabled={!usable(f)}
              hidden={!visible(f)}
              tabbable={f.id === focusable}
              onChoose={() => {
                if (f.id !== value && usable(f)) onChange(f.id);
              }}
              onArrow={move}
            />
          );
          if (f.kind !== "upload") return tile;
          return (
            <div key={f.id} className={cls("footage-cell", !visible(f) && "is-hidden")}>
              {tile}
              <button type="button" className="footage-remove" aria-label="Remove your video" title="Remove your video" data-upload-remove="" disabled={blocked} onClick={onRemove}>
                <Cross />
              </button>
            </div>
          );
        })}
      </div>
      <p className="footage-note">Your video never leaves this device: nothing is uploaded anywhere.</p>
    </div>
  );
};

const Tile: React.FC<{
  f: FootageDef;
  on: boolean;
  disabled: boolean;
  hidden: boolean;
  tabbable: boolean;
  onChoose: () => void;
  onArrow: (from: HTMLElement, key: string) => void;
}> = ({ f, on, disabled, hidden, tabbable, onChoose, onArrow }) => {
  /** The picture: coming, come, or not to be had. */
  const [state, setState] = useState<"coming" | "here" | "failed">("coming");
  const src = f.kind === "upload" ? (f.upload?.url ?? "") : `thumbs/${f.id}.jpg`;
  return (
    <button
      type="button"
      className={cls("footage-tile", on && "is-current", disabled && "is-disabled", hidden && "is-hidden", state === "here" && "has-picture")}
      role="radio"
      aria-checked={on}
      aria-disabled={disabled || undefined}
      tabIndex={tabbable && !disabled && !hidden ? 0 : -1}
      aria-label={f.label}
      title={disabled ? "The applied filters cannot use this footage" : undefined}
      data-footage-option={f.id}
      onClick={onChoose}
      onKeyDown={(e) => {
        if (e.altKey || e.metaKey || e.ctrlKey) return;
        if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) {
          e.preventDefault();
          e.stopPropagation();
          onArrow(e.currentTarget, e.key);
        }
        // Enter and Space press the button (Space only with keyboard focus: focused by the mouse,
        // the page takes Space for play and pause before it can press it)
      }}
    >
      <span className="footage-picture">
        {state === "failed" ? null : f.kind === "upload" ? (
          <video
            key={src}
            className="footage-img"
            // (a moment in: Safari shows no picture of a video at 0 until it plays)
            src={`${src}#t=0.1`}
            muted
            playsInline
            preload="metadata"
            aria-hidden="true"
            ref={(v) => {
              if (v && v.readyState >= 2 && state === "coming") setState("here");
            }}
            onLoadedData={() => setState("here")}
            onError={() => setState("failed")}
          />
        ) : (
          <img
            className="footage-img"
            src={src}
            alt=""
            width={320}
            height={180}
            loading="lazy"
            decoding="async"
            draggable={false}
            ref={(img) => {
              // already there (from the cache) before the handlers could hear it
              if (img && img.complete && img.naturalWidth > 0 && state === "coming") setState("here");
            }}
            onLoad={() => setState("here")}
            onError={() => setState("failed")}
          />
        )}
      </span>
    </button>
  );
};
