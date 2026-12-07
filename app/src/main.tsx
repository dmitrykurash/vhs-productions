import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
// @ts-expect-error -- @types/react-dom is not installed; createRoot is used as React 19 documents it
import { createRoot } from "react-dom/client";
import * as engineSide from "./engine";
import { FOOTAGE, footageById } from "./footage";
import * as reelSide from "./reel";
import { Cassette } from "./shell/cassette";
import { BarButton, cls, Dropdown, Slider, Switch, keyboardFocus } from "./shell/controls";
import { ExportPanel, ExportRunning, useExport } from "./shell/exporter";
import { FootagePicker } from "./shell/footage";
import { EffectList } from "./shell/list";
import { PHONE, TOUCH, useMedia } from "./shell/media";
import { LayersPanel, ROW_TYPE, type Drag } from "./shell/layers";
import { Stage, type ViewMode } from "./shell/stage";
import { DropOverlay, useUpload, type Said } from "./shell/upload";
import * as S from "./stack";
import { GROUPS, type EffectMeta, type FootageDef, type Layer, type Params, type Side } from "./types";
import "./style.css";

/**
 * The shell of the filters tool: an editor. A top bar on the bare ground (the name, Quality, Upload
 * video, Export); at the left the layers (the stack of applied filters, with Reset and Clear) above
 * the library of filters, and under it one line saying who made the site; in the middle only the picture, the whole cell, filling it or fitted inside
 * it, with Play/Pause and the fit/fill button on it; at the right the footage (the visitor's video and
 * the site's own, as thumbnails) and the settings of the selected layer, or, while it is open, the
 * export. On a phone: one column, the picture kept in view at the top in its own shape, and three
 * tabs under it (footage, filters with the layers above them, settings). It knows the two sides only by the contract
 * (types.ts); the logic that is not drawing (the rules of a stack, the footage it allows, the
 * address) is in stack.ts.
 *
 * The address of what is on screen is the hash (stack.ts, writeAddress): `#A13`,
 * `#A13?track=0.6&footage=chase`, `#A13+C02?A13.track=0.6&sel=A13`. Opening such a link restores it
 * (the visitor's video excepted: it is not kept after a reload). The bare address is the first
 * screen (stack.ts, HOME), and the first screen, untouched, writes the bare address.
 */

const SIDES: Record<EffectMeta["renderer"], Side> = { engine: engineSide, reel: reelSide };
const ORDER: string[] = GROUPS.map((g) => g[0]);
const idNumber = (id: string) => Number(id.slice(1).replace(/\D.*$/, "")) || 0;
const groupOrder = (id: string) => {
  const i = ORDER.indexOf(id[0]);
  return i < 0 ? ORDER.length : i;
};

const EFFECTS: EffectMeta[] = (() => {
  const seen = new Set<string>();
  const all: EffectMeta[] = [];
  for (const side of [SIDES.engine, SIDES.reel]) {
    for (const e of side.EFFECTS ?? []) {
      if (seen.has(e.id)) {
        console.error(`Two effects have the id ${e.id}; the second (${e.name}, ${e.renderer}) is left out.`);
        continue;
      }
      seen.add(e.id);
      all.push(e);
    }
  }
  return all.sort((a, b) => groupOrder(a.id) - groupOrder(b.id) || idNumber(a.id) - idNumber(b.id) || a.id.localeCompare(b.id));
})();
/** The catalog of the site's own footage; CAT is it with the visitor's video in it, while there is one. */
const BASE = S.makeCatalog(EFFECTS, FOOTAGE);
let CAT = BASE;

/**
 * What an address that names nothing the page has opens: this filter alone, on its own footage. (A
 * stranger sees the first screen, stack.ts HOME, at the bare address; this, only if it cannot be shown.)
 */
const FIRST = "A13";
/** From this many layers on, a click on a row adds it (as "+" does) rather than showing it in their place. */
const CLICK_ADDS = 2;

/** Text fields and the like: the page's keys leave them alone. */
const typing = (el: Element | null) => Boolean(el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || (el as HTMLElement).isContentEditable));

/** The address put in place (no new entry in the history); "" is the bare address, with no "#" left at its end. */
const writeHash = (h: string) => {
  try {
    if (window.location.hash !== h || (!h && window.location.href.endsWith("#"))) window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}${h}`);
  } catch {
    // too many in a short time (Safari refuses past about a hundred): the next write puts it right
  }
};

/** Whether an address asks for the visitor's video (which a new page does not have). */
const asksForUpload = (hash: string) => /[?&]footage=upload(&|$)/.test(hash);
const NOT_KEPT: Said = { head: "Your video is not kept after a reload", text: "Add it again with Upload, or drop it on the page." };

const firstScreen = (): { screen: S.Screen; said: Said } => {
  const hash = window.location.hash;
  const parsed = S.parseAddress(CAT, hash);
  const lost = asksForUpload(hash) ? NOT_KEPT : null;
  if (parsed) {
    const why = parsed.whys.map((w) => S.explain(CAT, w, parsed.screen.ids)).join(" ");
    return { screen: parsed.screen, said: lost ?? (why ? { text: why } : {}) };
  }
  const empty: S.Screen = { ids: [], selected: null, params: {}, footage: S.fitFootage(CAT, [], FOOTAGE[0]?.id) };
  // an address that names nothing that can be shown (or no address, where there is no first screen): the first filter alone
  const first = EFFECTS.find((e) => e.id === FIRST) ?? EFFECTS[0];
  const named = hash.replace(/^#/, "").trim() !== "";
  return {
    screen: first ? { ...empty, ids: [first.id], selected: first.id, footage: S.fitFootage(CAT, [first.id], first.footage) } : empty,
    said: named && first ? { text: `The address names no filter this page has: ${first.id} is shown.` } : {},
  };
};

/** The line under the layers: says something for a few seconds (or until the next thing, when held). */
const useMessage = (first: Said): [Said, (s: Said | string, hold?: boolean) => void] => {
  const [said, setSaid] = useState<Said>(first);
  const timer = useRef(0);
  const say = useCallback((s: Said | string, hold = false) => {
    window.clearTimeout(timer.current);
    const next = typeof s === "string" ? (s ? { text: s } : {}) : s;
    setSaid(next);
    if ((next.head || next.text) && !hold) timer.current = window.setTimeout(() => setSaid({}), 6000);
  }, []);
  useEffect(() => {
    if (first.head || first.text) timer.current = window.setTimeout(() => setSaid({}), 8000);
    return () => window.clearTimeout(timer.current);
  }, []);
  return [said, say];
};

/** The layers of one side, the same array as long as their effects and settings are the same. */
const useLayers = (ids: string[], params: Record<string, Params>, renderer: EffectMeta["renderer"]): Layer[] => {
  const layers = S.sideIds(CAT, ids, renderer).map((id) => {
    const effect = CAT.byId.get(id)!;
    return { effect, params: S.settingsOf(effect, params[id]) };
  });
  const key = JSON.stringify(layers.map((l) => [l.effect.id, l.params]));
  return useMemo(() => layers, [key]);
};

type Tab = "footage" | "filters" | "settings";

/** Fill or fit, as the visitor last chose (this browser); fill when never chosen. */
const VIEW_KEY = "vhs-view";
const storedView = (): ViewMode => {
  try {
    return window.localStorage.getItem(VIEW_KEY) === "fit" ? "fit" : "fill";
  } catch {
    return "fill";
  }
};

const App: React.FC = () => {
  const [boot] = useState(firstScreen);
  const [screen, setScreen] = useState<S.Screen>(boot.screen);
  /** What is on screen, known at once (before React has drawn it): a key pressed again moves on from here. */
  const cur = useRef(screen);
  const commit = useCallback((next: S.Screen) => {
    cur.current = next;
    setScreen(next);
  }, []);
  /**
   * The footage the visitor has (stack.ts, standInWhy): the tile they clicked, their video, or, until
   * they choose, what the first screen showed. A change of the filters never changes it: every stack
   * is shown on it, or, if it cannot use it, on its own until one can. Null until something has been
   * shown on footage (a first screen with a picture of its own). In state too, for the page to show.
   */
  const chosen = useRef<string | null>(S.footageKinds(CAT, boot.screen.ids) ? boot.screen.footage : null);
  const [chosenId, setChosenId] = useState(chosen.current);
  /** The last of the site's footage chosen, to go back to when the visitor's video is taken off. */
  const lastSample = useRef<string | null>(chosen.current);
  const choose = (fid: string | null) => {
    chosen.current = fid;
    if (fid && fid !== S.UPLOAD) lastSample.current = fid;
    setChosenId(fid);
  };
  /** The line under the layers says why the picture is away from that footage (`land` says it). */
  const standing = useRef(false);
  /** Why the picture is away from it now (null: it is on it), so that the same reason is not said again on every change. */
  const away = useRef<string | null>(null);
  const [playing, setPlaying] = useState(true);
  const [mount, setMount] = useState(0);
  const [filter, setFilter] = useState("");
  const [drag, setDrag] = useState<Drag | null>(null);
  const [overPicture, setOverPicture] = useState(false);
  const [message, sayRaw] = useMessage(boot.said);
  /** Anything said takes the place of the footage's reason on the line. */
  const say = useCallback((s: Said | string, hold?: boolean) => {
    standing.current = false;
    sayRaw(s, hold);
  }, []);
  const phone = useMedia(PHONE);
  const touch = useMedia(TOUCH);
  const [tab, setTab] = useState<Tab>("filters");
  const [exportOpen, setExportOpen] = useState(false);
  // folded by default where the window is short, so that the settings stay in view under the footage
  const [folded, setFolded] = useState(() => typeof window !== "undefined" && window.innerHeight < 900);
  /** The click rule has been told once. */
  const toldClick = useRef(false);
  /** The quality the sides draw at, from the address (stack.ts: QUALITIES); changed in place, no reload. */
  const [quality, setQuality] = useState<S.QualityId | "custom">(() => S.qualityOf(window.location.search));
  /** How the picture takes the centre: fill (cut where it overflows) or fit; remembered, not in the address. */
  const [view, setView] = useState<ViewMode>(storedView);
  /** The centre cuts the picture now (fill, in a cell of another shape): the export says the file holds it whole. */
  const [cut, setCut] = useState(false);
  const chooseView = (v: ViewMode) => {
    setView(v);
    try {
      window.localStorage.setItem(VIEW_KEY, v);
    } catch {
      // no storage: the choice holds until the page is left
    }
  };

  const exp = useExport({ sides: SIDES, say });
  const running = exp.state.phase === "running";

  /**
   * A stack on screen (with its selection): on the footage the visitor has if it can use it, else on
   * its own, the reason said on the line under the layers after any other (`said`) when the picture
   * leaves their footage or the reason changes (not again on every change while it holds); the
   * reason goes when the picture is back on their footage. `tell` false: nothing said, the reason
   * returned for the caller to say. (Always a fresh screen object: the picture is drawn again even
   * when the address does not change, as it must be for a new video.)
   */
  const land = (next: S.Screen, said: string[] = [], tell = true): string | null => {
    const why = S.standInWhy(CAT, next.ids, chosen.current);
    const fresh = why !== null && why !== away.current;
    away.current = why;
    if (tell) {
      const words = fresh ? [...said, why] : said;
      if (words.length) {
        say(words.join(" "));
        standing.current = fresh;
      } else if (!why && standing.current) say("");
    }
    commit({ ...next, footage: S.fitFootage(CAT, next.ids, chosen.current) });
    return why;
  };

  const up = useUpload({
    say,
    blocked: running,
    onReady: (f: FootageDef) => {
      CAT = S.withUpload(BASE, f);
      choose(S.UPLOAD);
      return land(cur.current, [], false) ?? undefined;
    },
    onRemoved: () => {
      CAT = S.withUpload(BASE, null);
      choose(lastSample.current);
      return land(cur.current, [], false) ?? undefined;
    },
  });

  // the address follows what is on screen: written a moment after the last change, so that a
  // slider dragged does not rewrite it on every move (browsers throttle that, Safari with an error)
  const hashTimer = useRef(0);
  useEffect(() => {
    // nothing shown on footage before (the first screen drew a picture of its own): the first footage shown is the visitor's
    if (chosen.current === null && S.footageKinds(CAT, screen.ids)) choose(screen.footage);
    window.clearTimeout(hashTimer.current);
    hashTimer.current = window.setTimeout(() => writeHash(S.writeAddress(CAT, cur.current)), 150);
  }, [screen]);
  useEffect(() => {
    writeHash(S.writeAddress(CAT, cur.current));
    // leaving the page with a write still waiting: it is made now
    const flush = () => writeHash(S.writeAddress(CAT, cur.current));
    window.addEventListener("pagehide", flush);
    return () => window.removeEventListener("pagehide", flush);
  }, []);
  // a link pasted into the address bar is followed; one that names nothing is put back to what is on screen
  useEffect(() => {
    const on = () => {
      // a link pasted over a write still waiting: the link wins
      window.clearTimeout(hashTimer.current);
      const hash = window.location.hash;
      const parsed = S.parseAddress(CAT, hash);
      const now = S.writeAddress(CAT, cur.current);
      if (!parsed) return writeHash(now);
      const next: S.Screen = { ...parsed.screen, params: { ...cur.current.params, ...parsed.screen.params } };
      if (asksForUpload(hash) && !CAT.footageById.has(S.UPLOAD)) say(NOT_KEPT);
      else if (parsed.whys.length) say(parsed.whys.map((w) => S.explain(CAT, w, next.ids)).join(" "));
      // the same thing written another way (#a13 for #A13): only the address is put right
      if (S.writeAddress(CAT, next) === now) return writeHash(now);
      // a link opens as it always did, on the footage it names (or its stack's own): that is the
      // visitor's footage from now on, unless the stack has a picture of its own
      if (S.footageKinds(CAT, next.ids)) choose(next.footage);
      // (a link to a picture of its own says nothing of the visitor's footage: they followed it)
      away.current = S.standInWhy(CAT, next.ids, chosen.current);
      if (standing.current) say("");
      commit(next);
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  // a drag that ends anywhere (dropped outside the page, Escape) is forgotten
  useEffect(() => {
    const end = () => setDrag(null);
    window.addEventListener("dragend", end);
    window.addEventListener("drop", end);
    return () => {
      window.removeEventListener("dragend", end);
      window.removeEventListener("drop", end);
    };
  }, []);

  // ------------------------------------------------------------------------------ what can be done
  /** One filter alone (`land` puts it on the visitor's footage). */
  const alone = (c: S.Screen, e: EffectMeta): S.Screen => ({ ...c, ids: [e.id], selected: e.id });
  const add = useCallback((id: string, at?: number, byClick = false) => {
    const c = cur.current;
    const r = S.insert(CAT, c.ids, id, at);
    if (r.at < 0) {
      if (r.why) say(S.explain(CAT, r.why, r.ids));
      return;
    }
    land({ ...c, ids: r.ids, selected: r.id }, r.why ? [S.explain(CAT, r.why, r.ids)] : []);
    // told once, the first time a click adds rather than shows
    if (byClick && r.changed && !r.why && !toldClick.current) {
      toldClick.current = true;
      say({ head: "Added to the layers", text: `With ${CLICK_ADDS} or more applied, a click on a filter adds it, as + does. Clear the layers to look through them one at a time.` });
    }
  }, []);
  /**
   * A row clicked: an applied filter has its layer selected; with fewer than CLICK_ADDS layers the
   * filter is shown in their place (the way to look through the library); with more it is added.
   */
  const show = useCallback((id: string) => {
    const e = S.effectOf(CAT, id);
    const c = cur.current;
    if (!e) return;
    if (c.ids.includes(e.id)) {
      if (c.selected !== e.id) commit({ ...c, selected: e.id });
      return;
    }
    if (c.ids.length >= CLICK_ADDS) return add(e.id, undefined, true);
    land(alone(c, e));
  }, []);
  const moveLayer = useCallback((id: string, at: number) => {
    const c = cur.current;
    const r = S.move(CAT, c.ids, id, at);
    const said = r.why ? [S.explain(CAT, r.why, r.ids)] : [];
    if (r.changed || c.selected !== r.id) land({ ...c, ids: r.ids, selected: r.id }, said);
    else if (said.length) say(said[0]);
  }, []);
  /** A layer one place earlier or later in the order of application. */
  const nudge = (id: string, by: -1 | 1) => {
    const c = cur.current;
    const v = S.visualOrder(c.ids).indexOf(id);
    if (v < 0) return;
    const rest = c.ids.filter((x) => x !== id);
    moveLayer(id, S.stackPlace(Math.max(0, Math.min(rest.length, v + by)), rest.length));
  };
  const removeLayer = useCallback((id: string) => {
    const c = cur.current;
    const ids = S.remove(c.ids, id);
    land({ ...c, ids, selected: S.selectedAfterRemoving(c.ids, id, c.selected) });
  }, []);
  const clear = useCallback(() => {
    const c = cur.current;
    if (c.ids.length) land({ ...c, ids: [], selected: null });
  }, []);
  const selectLayer = useCallback((id: string) => {
    const c = cur.current;
    if (c.selected !== id && c.ids.includes(id)) commit({ ...c, selected: id });
  }, []);
  const setParam = (id: string, key: string, v: Params[string]) => {
    const c = cur.current;
    const e = CAT.byId.get(id);
    if (!e) return;
    commit({ ...c, params: { ...c.params, [id]: { ...S.settingsOf(e, c.params[id]), [key]: v } } });
  };
  /** A tile clicked: that is the visitor's footage now. */
  const setFootage = (fid: string) => {
    choose(fid);
    land(cur.current);
  };
  const reset = () => {
    const c = cur.current;
    // every layer at its defaults; the first screen's layers at the first screen's settings
    commit({ ...c, params: { ...c.params, ...S.resetParams(CAT, c.ids) } });
    setMount((m) => m + 1);
    setPlaying(true);
  };
  const closeExport = () => {
    if (running) return;
    exp.back();
    setExportOpen(false);
  };
  const toggleExport = () => {
    if (exportOpen) return closeExport();
    exp.prepare();
    setExportOpen(true);
  };

  // ------------------------------------------------------------------------------------ the list
  const q = filter.trim().toLowerCase();
  // (what a visitor can read of a filter: its id, name, group and description)
  const visible = useMemo(() => (q ? EFFECTS.filter((e) => `${e.id} ${e.name} ${e.group} ${e.about}`.toLowerCase().includes(q)) : EFFECTS), [q]);

  // Up and down move through the list (as a click on a row does, while fewer than CLICK_ADDS layers
  // are applied; with more they only move the focus, since a click there would add) while the focus
  // is in the list or nowhere. Space plays and pauses unless the focus is in a text field or is
  // keyboard focus on a control (there Space keeps its own meaning); preventing it here also stops a
  // button that the mouse left focused from being pressed again by it.
  const tookSpace = useRef(false);
  useEffect(() => {
    const on = (ev: KeyboardEvent) => {
      const el = document.activeElement;
      if (ev.defaultPrevented || typing(el) || ev.metaKey || ev.ctrlKey || ev.altKey || running) return;
      const nowhere = !el || el === document.body || el === document.documentElement;
      if ((ev.key === "ArrowDown" || ev.key === "ArrowUp") && (nowhere || Boolean(el?.closest?.(".list")))) {
        if (!visible.length) return;
        ev.preventDefault();
        // from the row that has the focus (its main part or its "+"), else from the selected filter
        const inRow = el?.closest?.(".row")?.querySelector<HTMLElement>("[data-row]")?.dataset.row;
        const from = inRow ?? cur.current.selected;
        const i = visible.findIndex((e) => e.id === from);
        const j = i < 0 ? 0 : Math.max(0, Math.min(visible.length - 1, i + (ev.key === "ArrowDown" ? 1 : -1)));
        const browsing = cur.current.ids.length < CLICK_ADDS;
        if (browsing) show(visible[j].id);
        // the focus moves with it when it was in the list (and always when the arrows only move it)
        if (inRow || !browsing) window.requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-row="${CSS.escape(visible[j].id)}"]`)?.focus({ preventScroll: true }));
      } else if (ev.key === " " && (nowhere || !keyboardFocus(el))) {
        ev.preventDefault();
        tookSpace.current = true;
        // a held key repeats: it plays or pauses once
        if (!ev.repeat) setPlaying((p) => !p);
      }
    };
    // the Space taken: its release does not press the button the mouse left focused either
    const off = (ev: KeyboardEvent) => {
      if (ev.key !== " " || !tookSpace.current) return;
      tookSpace.current = false;
      ev.preventDefault();
    };
    window.addEventListener("keydown", on);
    window.addEventListener("keyup", off);
    return () => {
      window.removeEventListener("keydown", on);
      window.removeEventListener("keyup", off);
    };
  }, [visible, show, running]);

  // ------------------------------------------------------------------------------- the picture
  const engineLayers = useLayers(screen.ids, screen.params, "engine");
  const reelLayers = useLayers(screen.ids, screen.params, "reel");
  const footage = CAT.footageById.get(screen.footage) ?? footageById(S.fitFootage(CAT, screen.ids, null)) ?? FOOTAGE[0];
  const idle = useMemo(() => {
    const out = new Set<string>();
    for (const [side, layers] of [
      [SIDES.engine, engineLayers],
      [SIDES.reel, reelLayers],
    ] as const) {
      if (!layers.length || !side.idle) continue;
      try {
        for (const id of side.idle(layers) ?? []) out.add(id);
      } catch (e) {
        console.error(e);
      }
    }
    return out;
  }, [engineLayers, reelLayers]);
  const applied = useMemo(() => new Set(screen.ids), [screen.ids]);
  // the picture's shape: the side that draws it says (with engine layers the engine, else the reel
  // side); with no layers, the visitor's video in its own shape, the site's footage 16:9
  const aspect = engineLayers.length
    ? aspectOf(SIDES.engine, engineLayers, footage)
    : reelLayers.length
      ? aspectOf(SIDES.reel, reelLayers, footage)
      : footage.kind === "upload"
        ? footage.aspect
        : 16 / 9;

  const fromDrop = useCallback((e: React.DragEvent) => {
    const id = e.dataTransfer.getData(ROW_TYPE) || e.dataTransfer.getData("text/plain").trim();
    return CAT.byId.has(id) ? id : null;
  }, []);
  const rowDragged = (e: React.DragEvent) => drag?.kind === "row" || Array.from(e.dataTransfer?.types ?? []).includes(ROW_TYPE);

  // ------------------------------------------------------------------------------ the right side
  const selected = screen.selected ? CAT.byId.get(screen.selected) : undefined;
  const choices = S.footageChoices(CAT, screen.ids);
  const allowedKey = choices.map((f) => f.id).join();
  const allowed = useMemo(() => new Set(choices.map((f) => f.id)), [allowedKey]);
  const noFootage = choices.length ? "" : S.noFootageWhy(CAT, screen.ids) === "own" ? "This filter draws its own picture." : "No footage suits these filters together.";
  const settings = selected ? S.settingsOf(selected, screen.params[selected.id]) : {};
  const order = S.visualOrder(screen.ids);
  const at = selected ? order.indexOf(selected.id) : -1;

  const qualityPicker = (
    <Dropdown
      label="Quality"
      value={quality}
      choices={[
        ...S.QUALITIES.map((q) => ({ value: q.id, label: S.qualityLabel(q) })),
        ...(quality === "custom" ? [{ value: "custom", label: `Custom (${window.location.search.slice(1)})`, disabled: true }] : []),
      ]}
      onChange={(v) => setQuality(applyQuality(v as S.QualityId))}
      title="How large the picture is drawn while you work"
      disabled={running}
      data={{ "data-quality": quality }}
    />
  );

  /** Who made the site: one line at the foot of the left column (on a phone, the foot of the page). */
  const credit = (
    <div className="panel panel-credit" data-credit="">
      <span className="credit-by">Created by</span>{" "}
      <a className="credit-link" href="https://x.com/dmitrykurash" target="_blank" rel="noopener noreferrer" aria-label="Dmitry Kurash on X">
        @dmitrykurash
      </a>
    </div>
  );

  const settingsPart = selected ? (
    <section className="settings" data-controls={selected.id}>
      {/* two rows: the id and the name on one line (cut with an ellipsis if ever too long, the whole name in its title), then the arrows at the left and Remove at the right */}
      <header className="settings-head">
        <h2 className="settings-title">
          <span className="settings-id">{selected.id}</span>
          <span className="settings-name" title={selected.name}>
            {selected.name}
          </span>
        </h2>
        <div className="settings-actions">
          <button type="button" className="icon-button" aria-label="Apply it earlier" title="Earlier in the layers" data-nudge="-1" disabled={at <= 0} onClick={() => nudge(selected.id, -1)}>
            <Arrow left />
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label="Apply it later"
            title="Later in the layers"
            data-nudge="1"
            disabled={at < 0 || at >= order.length - 1}
            onClick={() => nudge(selected.id, 1)}
          >
            <Arrow />
          </button>
          <button type="button" className="text-button settings-remove" data-settings-remove="" onClick={() => removeLayer(selected.id)}>
            Remove
          </button>
        </div>
      </header>
      {selected.params.map((p) => (
        <Control key={`${selected.id}:${p.key}`} p={p} value={settings[p.key] ?? p.value} onChange={(v) => setParam(selected.id, p.key, v)} />
      ))}
      {selected.params.length ? null : <p className="settings-none">Nothing to set</p>}
      <div className="about" data-about={selected.id}>
        <p className="about-text">{selected.about}</p>
        {selected.note ? <p className="about-note">{selected.note}</p> : null}
      </div>
    </section>
  ) : (
    <section className="settings settings-empty" data-controls="">
      <h2 className="settings-title">No filters: the footage as it is</h2>
      <p className="about-text">
        {touch ? "Tap + beside a filter to add it to the layers." : "Click a filter to see it, or press + beside it to add it to the layers. Drag filters onto the layers to stack them."}
      </p>
    </section>
  );

  return (
    <div className={cls("app", phone && "is-phone", exportOpen && "is-exporting")} data-tab={tab}>
      <header className="top" data-top="">
        <div className="brand">
          <Cassette />
          <div className="wordmark">VHS.PRODUCTIONS</div>
        </div>
        <div className="top-actions">
          {phone ? null : qualityPicker}
          <BarButton onClick={up.pick} disabled={running || up.reading} data={{ "data-upload": "" }} label="Upload a video" title="Choose a video file, or drop one anywhere on the page">
            Upload
          </BarButton>
          <BarButton primary pressed={exportOpen} onClick={toggleExport} disabled={running} data={{ "data-export-open": "" }}>
            Export
          </BarButton>
        </div>
      </header>

      <div className="left" data-left="" inert={running}>
        <LayersPanel
          cat={CAT}
          ids={screen.ids}
          selected={screen.selected}
          idle={idle}
          drag={drag}
          overPicture={overPicture}
          message={message}
          touch={touch}
          onSelect={(id) => {
            selectLayer(id);
            if (phone) setTab("settings");
          }}
          onRemove={removeLayer}
          onClear={clear}
          onReset={reset}
          onAdd={add}
          onMove={moveLayer}
          onDrag={setDrag}
        />
        <aside className="panel panel-list">
          <EffectList
            groups={GROUPS}
            all={EFFECTS.length}
            visible={visible}
            applied={applied}
            selected={screen.selected}
            filter={filter}
            onFilter={setFilter}
            onShow={show}
            onAdd={(id) => add(id)}
            onDrag={setDrag}
          />
        </aside>
        {phone ? null : credit}
      </div>

      <main className="centre">
        <Stage
          engine={SIDES.engine}
          reel={SIDES.reel}
          engineLayers={engineLayers}
          reelLayers={reelLayers}
          footage={footage}
          playing={playing}
          onPlay={() => setPlaying((p) => !p)}
          mount={mount}
          taking={drag?.kind === "row"}
          onOver={setOverPicture}
          onDrop={(id) => {
            setDrag(null);
            add(id);
          }}
          dropped={fromDrop}
          accepts={rowDragged}
          aspect={aspect}
          exporting={exp.state.phase === "running" ? <ExportRunning state={exp.state} onCancel={exp.cancel} /> : null}
          view={view}
          onView={phone ? undefined : chooseView}
          onCropped={setCut}
          reading={up.reading}
        />
      </main>

      {phone && !exportOpen ? (
        <nav className="tabs" role="tablist" aria-label="Panels" data-tabs="">
          {(["footage", "filters", "settings"] as const).map((t) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} className={cls("tab", tab === t && "is-on")} data-tab-button={t} onClick={() => setTab(t)}>
              {t}
            </button>
          ))}
        </nav>
      ) : null}

      <aside className="panel panel-side">
        {exportOpen ? (
          <ExportPanel
            state={exp.state}
            ability={exp.ability}
            footage={footage}
            engine={engineLayers}
            reel={reelLayers}
            long={S.qualityLong(quality)}
            aspect={aspect}
            cropped={cut}
            onStart={exp.start}
            onBack={closeExport}
            onRetry={exp.retry}
            onClose={closeExport}
          />
        ) : (
          <>
            <section className="side-footage" data-chosen={chosenId ?? ""}>
              <FootagePicker
                all={CAT.footage}
                allowed={allowed}
                why={noFootage}
                value={footage.id}
                onChange={setFootage}
                reading={up.reading}
                onUpload={up.pick}
                onRemove={up.remove}
                folded={folded && !phone}
                onFold={setFolded}
                blocked={running}
              />
              {phone ? qualityPicker : null}
            </section>
            <section className="side-settings">{settingsPart}</section>
          </>
        )}
      </aside>

      {phone ? credit : null}
      {up.picker}
      <DropOverlay on={up.over} blocked={running} />
    </div>
  );
};

const Arrow: React.FC<{ left?: boolean }> = ({ left }) => (
  <svg width="12" height="10" viewBox="0 0 12 10" aria-hidden="true" focusable="false">
    <path d={left ? "M11 5H1.5M5 1L1 5l4 4" : "M1 5h9.5M7 1l4 4-4 4"} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/** One parameter of the selected filter: a slider, a dropdown or a switch. */
const Control: React.FC<{ p: EffectMeta["params"][number]; value: Params[string]; onChange: (v: Params[string]) => void }> = ({ p, value, onChange }) => {
  if (p.type === "toggle") return <Switch label={p.label} on={Boolean(value)} onChange={onChange} title={p.hint} data={{ "data-param": p.key, "data-kind": "toggle" }} />;
  if (p.type === "select")
    return (
      <Dropdown
        label={p.label}
        value={String(value)}
        choices={p.options.map((o) => ({ value: o.value, label: o.label }))}
        onChange={onChange}
        title={p.hint}
        data={{ "data-param": p.key, "data-kind": "select" }}
      />
    );
  return <Slider p={p} value={Number(value)} onChange={onChange} />;
};

/**
 * Another quality, in place: its query is written into the address (everything else in it kept)
 * with history.replaceState, and the caller renders again; the sides read the address on every render
 * or frame (types.ts, ViewProps), so nothing reloads and the visitor's video stays. The choice is
 * noted for this tab, so that index.html's first script leaves a phone at what was chosen after a
 * reload. Returns the quality now in the address.
 */
const applyQuality = (v: S.QualityId): S.QualityId | "custom" => {
  try {
    window.sessionStorage.setItem("vhs-quality", v);
  } catch {
    // no storage: a phone may start at Fast again after a reload
  }
  const search = S.withQuality(window.location.search, v);
  try {
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${search}${window.location.hash}`);
  } catch {
    // refused (too many writes in a short time): the address keeps the quality it had
  }
  return S.qualityOf(window.location.search);
};

/** Width over height of what a side draws for these layers on this footage; 16:9 when it does not say. */
const aspectOf = (side: Side, layers: Layer[], footage: FootageDef) => {
  try {
    const a = side.aspect?.(layers, footage);
    return typeof a === "number" && Number.isFinite(a) && a > 0 ? a : 16 / 9;
  } catch (e) {
    console.error(e);
    return 16 / 9;
  }
};

const root = document.getElementById("root");
if (root) createRoot(root).render(<App />);
