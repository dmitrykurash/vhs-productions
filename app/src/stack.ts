/**
 * The logic of the shell, apart from drawing: the rules of a stack of effects, the footage a stack
 * allows, the address (the hash) of what is on screen, and the values of parameters. Pure: it
 * imports nothing from React or the page, so app/tools/stack-check.mjs can run it in node.
 *
 * A stack is a list of effect ids in the order they are applied (types.ts): the first is applied to
 * the footage, each next one to the result. The rules:
 *   - an effect is in it once at most;
 *   - every engine effect ("shader effect") comes before every reel effect ("browser filter");
 *   - a reel effect marked `first` can only be the first, and only with no engine effect in it.
 * Every function here that makes a stack keeps them; one asked to break them moves the effect to the
 * nearest place that keeps them, or refuses, and says why (a `Why`, worded by `explain`).
 */
import type { EffectMeta, FootageDef, ParamDef, Params } from "./types";

export type Kind = FootageDef["kind"];
export type RangeDef = Extract<ParamDef, { type: "range" }>;
type Value = Params[string];

/**
 * How the rows read in the layers panel. "first-top": the top row is applied first (to the footage),
 * each row under it is applied to the result of those above it, and a new filter lands at the bottom.
 * "first-bottom" turns the panel round (the order of application, and so the rules and the address,
 * stay as they are).
 */
export const LAYER_ORDER: "first-top" | "first-bottom" = "first-top";

/** A visual position in the layers panel (0 = the top row) as a place in the stack, and the reverse; `n` is the number of places. */
export const stackPlace = (visual: number, n: number) => (LAYER_ORDER === "first-top" ? visual : n - visual);
/** The layers of a stack, from the top row down. */
export const visualOrder = <T>(ids: readonly T[]): T[] => (LAYER_ORDER === "first-top" ? [...ids] : [...ids].reverse());

// ----------------------------------------------------------------------------------- the catalog
export type Catalog = {
  effects: EffectMeta[];
  footage: FootageDef[];
  byId: Map<string, EffectMeta>;
  byUpper: Map<string, EffectMeta>;
  footageById: Map<string, FootageDef>;
};

/** The effects and footage the rules and the address know of. The first effect of an id wins. */
export const makeCatalog = (effects: readonly EffectMeta[], footage: readonly FootageDef[]): Catalog => {
  const byId = new Map<string, EffectMeta>();
  const byUpper = new Map<string, EffectMeta>();
  for (const e of effects) {
    if (byId.has(e.id)) continue;
    byId.set(e.id, e);
    if (!byUpper.has(e.id.toUpperCase())) byUpper.set(e.id.toUpperCase(), e);
  }
  const footageById = new Map<string, FootageDef>();
  for (const f of footage) if (!footageById.has(f.id)) footageById.set(f.id, f);
  return { effects: [...byId.values()], footage: [...footageById.values()], byId, byUpper, footageById };
};

/** The id of the visitor's own video (types.ts: there is one at a time). */
export const UPLOAD = "upload";

/**
 * The catalog with the visitor's video in it, first of the footage (or without one: `upload` null).
 * Any footage of kind "upload" the catalog had before is taken out.
 */
export const withUpload = (cat: Catalog, upload: FootageDef | null): Catalog => {
  const site = cat.footage.filter((f) => f.kind !== "upload");
  return makeCatalog(cat.effects, upload ? [upload, ...site] : site);
};

/** The effect of an id, written in any case ("a13" is A13); undefined if there is none. */
export const effectOf = (cat: Catalog, id: string | null | undefined): EffectMeta | undefined => {
  if (typeof id !== "string") return undefined;
  return cat.byId.get(id) ?? cat.byUpper.get(id.trim().toUpperCase());
};
const known = (cat: Catalog, ids: readonly string[]) => ids.map((id) => cat.byId.get(id)).filter((e): e is EffectMeta => Boolean(e));

/** Needs the footage itself, or has a subject of its own: can only be first, with no engine effect. */
export const isFirstOnly = (e: EffectMeta) => e.renderer === "reel" && e.first === true;

// ------------------------------------------------------------------------------------ the values
const decimalsOf = (x: number) => {
  if (!Number.isFinite(x)) return 0;
  for (let d = 0; d < 6; d++) {
    const k = Math.abs(x) * 10 ** d;
    if (Math.abs(k - Math.round(k)) < 1e-6 * Math.max(1, k)) return d;
  }
  return 6;
};
const lowOf = (p: RangeDef) => Math.min(p.min, p.max);
const highOf = (p: RangeDef) => Math.max(p.min, p.max);
/** A range's step: its own if it has a usable one, else a hundredth of the range. */
export const stepOf = (p: RangeDef) => (typeof p.step === "number" && Number.isFinite(p.step) && p.step > 0 ? p.step : Math.max(1e-6, (highOf(p) - lowOf(p)) / 100));
/** How many decimals a range's values have: those of its step, or of its ends if they have more (min 0.05, step 0.1). */
export const decimals = (p: RangeDef) => Math.max(decimalsOf(stepOf(p)), decimalsOf(lowOf(p)), decimalsOf(highOf(p)));
/**
 * A number as the range holds it: inside it and on its steps (counted from its minimum), or at its
 * maximum (always reachable, even where the steps do not land on it). Half way between two steps:
 * the upper one. Not a number: its default.
 */
export const snap = (p: RangeDef, v: number): number => {
  const lo = lowOf(p),
    hi = highOf(p),
    s = stepOf(p);
  const x = Number.isFinite(v) ? v : Number.isFinite(p.value) ? p.value : lo;
  const c = Math.min(hi, Math.max(lo, x));
  if (c >= hi) return Number(hi.toFixed(decimals(p)));
  // (the nudge: 0.95 / 0.1 is 9.4999... in floats, and half way goes up)
  const on = lo + Math.round((c - lo) / s + 1e-9) * s;
  return Number(Math.min(hi, Math.max(lo, on)).toFixed(decimals(p)));
};
/** Where a value sits in its range, 0 to 1. */
export const fraction = (p: RangeDef, v: number) => {
  const lo = lowOf(p),
    hi = highOf(p);
  return hi > lo ? Math.min(1, Math.max(0, (v - lo) / (hi - lo))) : 0;
};
/** The value at a place of the range (0 to 1), snapped. */
export const atFraction = (p: RangeDef, f: number) => snap(p, lowOf(p) + Math.min(1, Math.max(0, f)) * (highOf(p) - lowOf(p)));
/** A value moved by a number of steps, snapped. */
export const stepped = (p: RangeDef, v: number, steps: number) => snap(p, v + steps * stepOf(p));
export const ends = (p: RangeDef): [number, number] => [lowOf(p), highOf(p)];

/** A value as the controls show it: a range with all the decimals of its step ("0.30"), a switch on/off. */
export const showValue = (p: ParamDef, v: Value): string => {
  if (p.type === "range") {
    const n = Number(v);
    return Number.isFinite(n) ? n.toFixed(decimals(p)) : String(v);
  }
  if (p.type === "toggle") return v ? "on" : "off";
  return p.options.find((o) => o.value === v)?.label ?? String(v);
};
/** A value as the address writes it: as short as it goes ("0.3"), a switch 1 or 0. */
export const addressValue = (p: ParamDef, v: Value): string => {
  if (p.type === "range") return String(Number(snap(p, Number(v)).toFixed(decimals(p))));
  if (p.type === "toggle") return v ? "1" : "0";
  return String(v);
};
/** The same value (a range: within half a step). */
export const sameValue = (p: ParamDef, a: Value, b: Value) => (p.type === "range" ? Math.abs(Number(a) - Number(b)) < stepOf(p) / 2 : a === b);

/** Text (from the address, or typed) as a value the parameter takes; null: not one it can take. */
export const coerce = (p: ParamDef, raw: string): Value | null => {
  const t = String(raw ?? "").trim();
  if (p.type === "range") {
    const v = t === "" ? NaN : Number(t);
    return Number.isFinite(v) ? snap(p, v) : null;
  }
  if (p.type === "toggle") {
    const l = t.toLowerCase();
    return l === "1" || l === "true" || l === "on" ? true : l === "0" || l === "false" || l === "off" ? false : null;
  }
  const exact = p.options.find((o) => o.value === t);
  if (exact) return exact.value;
  return p.options.find((o) => o.value.toLowerCase() === t.toLowerCase())?.value ?? null;
};

export const defaultsOf = (e: EffectMeta): Params => Object.fromEntries(e.params.map((p) => [p.key, p.value]));

/**
 * An effect's settings, whole and usable: its defaults, with every remembered value that is one the
 * parameter takes (a range snapped, an unknown option or a wrong type left out).
 */
export const settingsOf = (e: EffectMeta, remembered: Params | undefined): Params => {
  const out = defaultsOf(e);
  if (!remembered) return out;
  for (const p of e.params) {
    const v = remembered[p.key];
    if (v === undefined) continue;
    if (p.type === "range" && typeof v === "number" && Number.isFinite(v)) out[p.key] = snap(p, v);
    else if (p.type === "toggle" && typeof v === "boolean") out[p.key] = v;
    else if (p.type === "select" && typeof v === "string" && p.options.some((o) => o.value === v)) out[p.key] = v;
  }
  return out;
};

// ------------------------------------------------------------------------------- the stack rules
/** Why an effect was put somewhere other than asked, or not put in at all. */
export type Why =
  /** a film filter asked for before (some of) the shader effects: placed after them */
  | { code: "after-shaders"; id: string }
  /** a shader effect asked for after (some of) the film filters: placed before them */
  | { code: "before-filters"; id: string }
  /** a film filter asked for before the first-only effect that leads the stack: placed after it */
  | { code: "after-first"; id: string; first: string }
  /** a first-only effect asked for after film filters: placed at the start */
  | { code: "to-start"; id: string }
  /** refused: a first-only effect, and the stack has a shader effect or another first-only effect */
  | { code: "first-refused"; id: string; because: string }
  /** refused: a shader effect, and the stack starts with a first-only effect */
  | { code: "shader-refused"; id: string; first: string }
  /** refused: no effect has this id */
  | { code: "unknown"; id: string };

export const REFUSALS: ReadonlySet<Why["code"]> = new Set(["first-refused", "shader-refused", "unknown"]);

/** What became of a stack asked to take an effect at a place. */
export type Placed = {
  ids: string[];
  /** The effect's id as the catalog writes it ("A13" for "a13"). */
  id: string;
  /** Where it is in `ids` now; -1 if it was refused. */
  at: number;
  /** False: the stack is as it was (the effect was there already, could not move, or was refused). */
  changed: boolean;
  /** Set when it was moved from the place asked for, or refused. */
  why?: Why;
};

/**
 * Where in a stack (`others`, which keeps the rules and does not hold the effect) an effect can go:
 * the insertion places lo..hi, or why it cannot go at all.
 */
export const slots = (cat: Catalog, others: readonly string[], id: string): { lo: number; hi: number } | { why: Why } => {
  const e = effectOf(cat, id);
  if (!e) return { why: { code: "unknown", id: String(id) } };
  const es = known(cat, others);
  const shaders = es.filter((x) => x.renderer === "engine").length;
  const lead = es.find(isFirstOnly);
  if (e.renderer === "engine") {
    if (lead) return { why: { code: "shader-refused", id: e.id, first: lead.id } };
    return { lo: 0, hi: shaders };
  }
  if (isFirstOnly(e)) {
    if (shaders) return { why: { code: "first-refused", id: e.id, because: es.find((x) => x.renderer === "engine")!.id } };
    if (lead) return { why: { code: "first-refused", id: e.id, because: lead.id } };
    return { lo: 0, hi: 0 };
  }
  return { lo: Math.max(shaders, lead ? 1 : 0), hi: others.length };
};

const clampPlace = (cat: Catalog, others: readonly string[], e: EffectMeta, want: number, lo: number, hi: number): { place: number; why?: Why } => {
  const place = Math.min(hi, Math.max(lo, want));
  if (place === want) return { place };
  if (e.renderer === "engine") return { place, why: { code: "before-filters", id: e.id } };
  if (isFirstOnly(e)) return { place, why: { code: "to-start", id: e.id } };
  const lead = known(cat, others).find(isFirstOnly);
  return { place, why: lead ? { code: "after-first", id: e.id, first: lead.id } : { code: "after-shaders", id: e.id } };
};

const placeIndex = (at: number | undefined, n: number) => (typeof at === "number" && Number.isFinite(at) ? Math.min(n, Math.max(0, Math.round(at))) : n);

/**
 * The stack with an effect put in at a place (an insertion index; by default the end: applied last).
 * Already in it: nothing changes (dropping it again only selects it). A place the rules do not allow:
 * the nearest one that they do, with the reason; no place at all: refused, with the reason.
 */
export const insert = (cat: Catalog, ids: readonly string[], id: string, at?: number): Placed => {
  const e = effectOf(cat, id);
  if (!e) return { ids: [...ids], id: String(id), at: -1, changed: false, why: { code: "unknown", id: String(id) } };
  const i = ids.indexOf(e.id);
  if (i >= 0) return { ids: [...ids], id: e.id, at: i, changed: false };
  const r = slots(cat, ids, e.id);
  if ("why" in r) return { ids: [...ids], id: e.id, at: -1, changed: false, why: r.why };
  const { place, why } = clampPlace(cat, ids, e, placeIndex(at, ids.length), r.lo, r.hi);
  return { ids: [...ids.slice(0, place), e.id, ...ids.slice(place)], id: e.id, at: place, changed: true, why };
};

/** The stack with one of its effects moved to a place (an insertion index into the stack without it), as near to it as the rules allow. */
export const move = (cat: Catalog, ids: readonly string[], id: string, at: number): Placed => {
  const e = effectOf(cat, id);
  const i = e ? ids.indexOf(e.id) : -1;
  if (!e || i < 0) return insert(cat, ids, id, at);
  const others = ids.filter((x) => x !== e.id);
  const r = slots(cat, others, e.id);
  // (cannot be refused: where it is keeps the rules, so `others` lets it in at least there)
  if ("why" in r) return { ids: [...ids], id: e.id, at: i, changed: false };
  const { place, why } = clampPlace(cat, others, e, placeIndex(at, others.length), r.lo, r.hi);
  const next = [...others.slice(0, place), e.id, ...others.slice(place)];
  return { ids: next, id: e.id, at: place, changed: place !== i, why };
};

/** The stack without an effect (taking one out never breaks the rules). */
export const remove = (ids: readonly string[], id: string) => ids.filter((x) => x !== id);

/** Which effect is selected after one is taken out: the same if it was another, else the one that took its place, else the one before it. */
export const selectedAfterRemoving = (ids: readonly string[], removed: string, selected: string | null): string | null => {
  if (selected !== removed && selected !== null && ids.includes(selected)) return selected;
  const i = ids.indexOf(removed);
  const rest = remove(ids, removed);
  if (!rest.length) return null;
  return rest[Math.min(i < 0 ? rest.length - 1 : i, rest.length - 1)];
};

/** Any list of ids as a stack that keeps the rules: unknown ids and repeats dropped, each next one put in at the end as `insert` would. */
export const arrange = (cat: Catalog, ids: readonly string[]): { ids: string[]; whys: Why[] } => {
  let out: string[] = [];
  const whys: Why[] = [];
  for (const raw of ids) {
    const r = insert(cat, out, raw);
    if (r.why) whys.push(r.why);
    out = r.ids;
  }
  return { ids: out, whys };
};

/** Whether a stack keeps the rules (and names only known effects, each once). */
export const keepsRules = (cat: Catalog, ids: readonly string[]) => {
  if (new Set(ids).size !== ids.length) return false;
  const es = ids.map((id) => cat.byId.get(id));
  if (es.some((e) => !e)) return false;
  let seenFilter = false;
  for (let i = 0; i < es.length; i++) {
    const e = es[i]!;
    if (e.renderer === "reel") seenFilter = true;
    else if (seenFilter) return false;
    if (isFirstOnly(e) && (i !== 0 || es.some((x) => x!.renderer === "engine"))) return false;
  }
  return true;
};

/** The stack's effects of one side, in order. */
export const sideIds = (cat: Catalog, ids: readonly string[], renderer: EffectMeta["renderer"]) => ids.filter((id) => cat.byId.get(id)?.renderer === renderer);

/** An effect as the viewer reads it: "A13 VHS tape". */
export const nameOf = (cat: Catalog, id: string) => {
  const e = effectOf(cat, id);
  return e ? `${e.id} ${e.name}` : id;
};
const subjectOf = (e: EffectMeta | undefined) => (e && !e.footageKinds.length ? "draws its own picture" : "draws from the footage itself");

/** Ids as words: "A13", "A13 and E01", "A13, A14 and E01". */
const listOf = (ids: readonly string[]) => (ids.length < 2 ? ids.join("") : `${ids.slice(0, -1).join(", ")} and ${ids[ids.length - 1]}`);

/**
 * A reason in plain words, for the quiet line at the foot of the layers. The visitor reads "filters", never the
 * two kinds the rules are made of: where a reason turns on them it names the filters of the stack
 * (`ids`, the stack the effect was put in) that it had to go before or after.
 */
export const explain = (cat: Catalog, why: Why, ids: readonly string[] = []): string => {
  const e = effectOf(cat, why.id);
  const of = (renderer: EffectMeta["renderer"]) => ids.filter((id) => id !== why.id && cat.byId.get(id)?.renderer === renderer);
  switch (why.code) {
    case "after-shaders": {
      const before = of("engine");
      return before.length
        ? `${listOf(before)} ${before.length > 1 ? "have" : "has"} to come first: ${why.id} was placed after ${before.length > 1 ? "them" : "it"}.`
        : `${why.id} was placed after the filters that have to come first.`;
    }
    case "before-filters": {
      const after = of("reel");
      return after.length ? `${why.id} has to come before ${listOf(after)}: it was placed there.` : `${why.id} has to come before some of the filters: it was placed there.`;
    }
    case "after-first":
      return `${nameOf(cat, why.first)} ${subjectOf(effectOf(cat, why.first))}, so it comes first: ${why.id} was placed after it.`;
    case "to-start":
      return `${nameOf(cat, why.id)} ${subjectOf(e)}, so it can only come first: it was placed at the start.`;
    case "first-refused":
      return `${nameOf(cat, why.id)} ${subjectOf(e)}, so it cannot follow other filters. Clear the layers first.`;
    case "shader-refused":
      return `${nameOf(cat, why.first)} ${subjectOf(effectOf(cat, why.first))}, so nothing can come before it: ${why.id} cannot be added. Clear the layers first.`;
    case "unknown":
      return `There is no filter ${why.id}: it was left out.`;
  }
};

// -------------------------------------------------------------------------------------- footage
/** The kinds of the site's own footage, which an effect names in `footageKinds`. */
const SITE_KINDS = ["reel", "clip"] as const satisfies readonly Kind[];
/** Every kind, in the order the footage is offered: the visitor's video first. */
const KINDS: readonly Kind[] = ["upload", ...SITE_KINDS];

/** The effects of a stack that read the footage: its shader effects if it has any, else its film filters. */
export const readers = (cat: Catalog, ids: readonly string[]): EffectMeta[] => {
  const es = known(cat, ids);
  const shaders = es.filter((e) => e.renderer === "engine");
  return shaders.length ? shaders : es;
};

/**
 * The kinds of footage a stack can be shown on, among those the catalog has: those every effect that
 * reads the footage accepts (an empty stack: all). The visitor's video is taken by every effect that
 * takes footage at all (a non-empty `footageKinds`, types.ts). Null: no choice is offered (the first
 * of them has a subject of its own, or they accept no kind in common).
 */
export const footageKinds = (cat: Catalog, ids: readonly string[]): Kind[] | null => {
  const has = (k: Kind) => cat.footage.some((f) => f.kind === k);
  const rs = readers(cat, ids);
  if (!rs.length) return KINDS.filter(has);
  if (!rs[0].footageKinds.length) return null;
  const takes = (k: Kind) => rs.every((r) => (k === "upload" ? r.footageKinds.length > 0 : r.footageKinds.includes(k)));
  const kinds = KINDS.filter((k) => has(k) && takes(k));
  return kinds.length ? kinds : null;
};

/** Why a stack offers no footage (footageKinds is null): the first effect that reads it draws its own picture, or they take no footage in common. */
export const noFootageWhy = (cat: Catalog, ids: readonly string[]): "own" | "none" => {
  const rs = readers(cat, ids);
  return rs[0] && !rs[0].footageKinds.length ? "own" : "none";
};

/** The footage a stack is shown on by default: that of the first effect that reads the footage (the first whose own footage it allows). */
export const defaultFootage = (cat: Catalog, ids: readonly string[]): string => {
  const kinds = footageKinds(cat, ids);
  for (const r of readers(cat, ids)) {
    const f = cat.footageById.get(r.footage);
    if (f && (!kinds || kinds.includes(f.kind))) return f.id;
  }
  // the site's own footage before the visitor's video, which is shown when it is asked for
  const site = cat.footage.filter((f) => f.kind !== "upload");
  return (kinds ? (site.find((f) => kinds.includes(f.kind)) ?? cat.footage.find((f) => kinds.includes(f.kind))) : undefined)?.id ?? site[0]?.id ?? cat.footage[0]?.id ?? "";
};

/** The footage to show a stack on: the one asked for if the stack allows it, else the stack's default. */
export const fitFootage = (cat: Catalog, ids: readonly string[], want: string | null | undefined): string => {
  const kinds = footageKinds(cat, ids);
  const f = want ? cat.footageById.get(want) : undefined;
  return kinds && f && kinds.includes(f.kind) ? f.id : defaultFootage(cat, ids);
};

/** The footage a stack offers, in the order of the catalog (an empty list: no choice). */
export const footageChoices = (cat: Catalog, ids: readonly string[]): FootageDef[] => {
  const kinds = footageKinds(cat, ids);
  return kinds ? cat.footage.filter((f) => kinds.includes(f.kind)) : [];
};

/**
 * The footage stays when the filters change. The shell keeps the footage the visitor has (`want`:
 * the tile they clicked, their video, or what the first screen showed) and shows every stack on it
 * (fitFootage); a stack that cannot use it is shown on its own default instead, and the picture
 * comes back to `want` by itself as soon as a stack can. This is why, in words, while it is away
 * from it; null while the picture is on it (or nothing is wanted).
 */
export const standInWhy = (cat: Catalog, ids: readonly string[], want: string | null | undefined): string | null => {
  const f = want ? cat.footageById.get(want) : undefined;
  if (!f || fitFootage(cat, ids, f.id) === f.id) return null;
  const yours = f.kind === "upload" ? "your video" : "the footage you chose";
  const back = `${yours[0].toUpperCase()}${yours.slice(1)} comes back`;
  const rs = readers(cat, ids);
  if (!rs[0].footageKinds.length) return `${nameOf(cat, rs[0].id)} draws its own picture. ${back} with the next filter that takes footage.`;
  // (one of them cannot: the footage the stack takes is what all of them take)
  const r = rs.find((x) => (f.kind === "upload" ? !x.footageKinds.length : !(x.footageKinds as Kind[]).includes(f.kind))) ?? rs[0];
  return `${nameOf(cat, r.id)} cannot be shown on ${yours}. ${back} when the filters can use it.`;
};

// ---------------------------------------------------------------------------------- the address
/** What is on screen, as the address holds it. */
export type Screen = {
  /** The stack, in the order of application. */
  ids: string[];
  /** The layer whose controls are shown. */
  selected: string | null;
  /** Settings by effect id (only those of the stack are written). */
  params: Record<string, Params>;
  footage: string;
};

/** The address of an empty stack. */
export const EMPTY = "none";

/**
 * The first screen: what the bare address (no hash, or an empty one) opens, as the site's owner set
 * it. Five layers, the first applied first: snow, the VHS tape, a portable set, the glitch and the
 * print's grain, dust and scratches, at their defaults but for the settings `params` gives (the
 * portable set's Closer at 0, the owner's: the eye as the rest of the stack frames it, not a few of
 * the set's cells close up; the filter's own default stays 0.6 everywhere else); the glitch
 * selected; on the eye, which is then the visitor's footage. The address of exactly that screen is
 * the bare one (writeAddress), the bare address opens it (readAddress), and Reset on its layers gives
 * its settings (resetParams). A catalog that cannot show it as it is (an effect missing, a stack the
 * rules would change, footage it cannot use, a setting an effect does not take) has no first screen:
 * the bare address names nothing there, and the shell shows its first filter alone, as before.
 */
export const HOME = { ids: ["A08", "A13", "E03", "D04", "C08"], selected: "D04", footage: "m-eye", params: { E03: { closer: 0 } } } as const;

/** The first screen's settings of each of its layers: the defaults with HOME's own laid over them; null if one of these is not a setting its effect takes as it is. */
const homeParams = (cat: Catalog): Record<string, Params> | null => {
  const own: Partial<Record<string, Params>> = HOME.params;
  const out: Record<string, Params> = {};
  for (const id of HOME.ids) {
    const e = cat.byId.get(id);
    if (!e) return null;
    const mine = own[id] ?? {};
    const set = settingsOf(e, mine);
    for (const [key, v] of Object.entries(mine)) {
      const p = e.params.find((q) => q.key === key);
      if (!p || !sameValue(p, set[key], v)) return null;
    }
    out[id] = set;
  }
  return out;
};

/** The first screen in this catalog, every setting at its default but HOME's own; null if the catalog cannot show it as it is. */
export const homeScreen = (cat: Catalog): Screen | null => {
  const ids: string[] = [...HOME.ids];
  if (!ids.every((id) => cat.byId.has(id))) return null;
  const r = arrange(cat, ids);
  if (r.whys.length || r.ids.join() !== ids.join()) return null;
  if (!cat.footageById.has(HOME.footage) || fitFootage(cat, ids, HOME.footage) !== HOME.footage) return null;
  const params = homeParams(cat);
  if (!params) return null;
  return { ids, selected: HOME.selected, params, footage: HOME.footage };
};

/** Whether a screen is the first screen: the same layers in the same order, the same one selected, the same footage, every setting the first screen's. */
export const isHome = (cat: Catalog, s: Screen): boolean => {
  const h = homeScreen(cat);
  if (!h || s.ids.join(SEPARATOR) !== h.ids.join(SEPARATOR) || s.selected !== h.selected || s.footage !== h.footage) return false;
  return h.ids.every((id) => {
    const e = cat.byId.get(id)!;
    const set = settingsOf(e, s.params[id]);
    return e.params.every((p) => sameValue(p, set[p.key], h.params[id][p.key]));
  });
};

/**
 * The settings Reset gives a stack's layers: each effect's defaults, and for the first screen's
 * layers (the same, in the same order) the first screen's settings, so that Reset on the first
 * screen keeps it (whatever the footage and the selected layer).
 */
export const resetParams = (cat: Catalog, ids: readonly string[]): Record<string, Params> => {
  const home = ids.join(SEPARATOR) === HOME.ids.join(SEPARATOR) && homeScreen(cat) ? homeParams(cat) : null;
  const out: Record<string, Params> = {};
  for (const id of ids) {
    const e = cat.byId.get(id);
    if (e) out[id] = home?.[id] ?? defaultsOf(e);
  }
  return out;
};

/** Keys of the address that are not settings; a setting of the same name is written with its effect's id. */
const RESERVED = new Set(["footage", "sel"]);
const SEPARATOR = "+";

const tryDecode = (s: string): string | null => {
  try {
    return decodeURIComponent(s);
  } catch {
    return null;
  }
};
const enc = (s: string) => encodeURIComponent(s);

/**
 * The address of what is on screen:
 *
 *   #<id>+<id>+...?<setting>=<value>&...&sel=<id>&footage=<id>
 *
 *   - the ids in the order of the layers' application (the first is applied to the footage); an
 *     empty stack is `#none`;
 *   - a setting is written only when it differs from the effect's default, as `<id>.<key>=<value>`,
 *     or, when the stack holds one effect, as `<key>=<value>` (the first form of the site's links);
 *   - `sel` only when the selected layer is not the last;
 *   - `footage` once, only when it is not the stack's default and the stack offers a choice;
 *   - the first screen (HOME) is the bare address: "".
 *
 * `#A13`, `#A13?track=0.6&footage=chase`, `#A13+C02?A13.track=0.6&C02.amount=40&sel=A13`.
 */
export const writeAddress = (cat: Catalog, s: Screen): string => {
  if (isHome(cat, s)) return "";
  const ids = s.ids.filter((id) => cat.byId.has(id));
  const parts: string[] = [];
  const solo = ids.length === 1;
  for (const id of ids) {
    const e = cat.byId.get(id)!;
    const set = settingsOf(e, s.params[id]);
    for (const p of e.params) {
      if (sameValue(p, set[p.key], p.value)) continue;
      const key = solo && !RESERVED.has(p.key) && !p.key.includes(".") ? p.key : `${e.id}.${p.key}`;
      parts.push(`${enc(key)}=${enc(addressValue(p, set[p.key]))}`);
    }
  }
  if (s.selected && ids.includes(s.selected) && s.selected !== ids[ids.length - 1]) parts.push(`sel=${enc(s.selected)}`);
  if (footageKinds(cat, ids) && s.footage && cat.footageById.has(s.footage) && fitFootage(cat, ids, s.footage) === s.footage && s.footage !== defaultFootage(cat, ids))
    parts.push(`footage=${enc(s.footage)}`);
  return `#${ids.length ? ids.join(SEPARATOR) : EMPTY}${parts.length ? `?${parts.join("&")}` : ""}`;
};

/**
 * What an address puts on screen, made to keep the rules: unknown ids, settings and values dropped,
 * values snapped into their ranges, the stack arranged as `arrange` does (the reasons in `whys`).
 * An empty address (none, "#", spaces) is the first screen (HOME). Null: it names nothing that can
 * be shown (only unknown ids, or an empty address in a catalog with no first screen). Never throws.
 */
export const parseAddress = (cat: Catalog, hash: string | null | undefined): { screen: Screen; whys: Why[] } | null => {
  try {
    return readAddress(cat, String(hash ?? ""));
  } catch (e) {
    console.error(e);
    return null;
  }
};

/** The same, without the net: a throw here is a fault of this module (app/tools/stack-check.mjs calls it to find one). */
export const readAddress = (cat: Catalog, hash: string): { screen: Screen; whys: Why[] } | null => {
  let raw = hash.replace(/^#/, "");
  if (!raw.trim()) {
    const home = homeScreen(cat);
    return home ? { screen: home, whys: [] } : null;
  }
  // a link whose "?" was encoded with the rest of it (some apps do that): read it decoded
  if (!raw.includes("?") && /%3f/i.test(raw)) raw = tryDecode(raw) ?? raw;
  const q = raw.indexOf("?");
  const head = q < 0 ? raw : raw.slice(0, q);
  const query = q < 0 ? "" : raw.slice(q + 1);
  // each id on its own: a malformed % sequence spoils only the id it is in
  const tokens = head
    .split(/\+|,|\s|%2b|%2c|%20/i)
    .map((t) => (tryDecode(t) ?? t).trim())
    .filter((t) => t && t.toLowerCase() !== EMPTY);
  // no ids at all (`#none`, `#?footage=chase`): an empty stack; ids of which none is known: nothing
  const { ids, whys } = arrange(cat, tokens);
  if (tokens.length && !ids.length) return null;

  const params: Record<string, Params> = {};
  for (const id of ids) params[id] = defaultsOf(cat.byId.get(id)!);
  let footage: string | undefined;
  let selected: string | null = null;
  let entries: [string, string][] = [];
  try {
    entries = [...new URLSearchParams(query)];
  } catch {
    entries = [];
  }
  const inStack = known(cat, ids);
  for (const [k0, v] of entries) {
    const k = k0.trim();
    if (!k) continue;
    if (k === "footage") {
      footage = v.trim();
      continue;
    }
    if (k === "sel") {
      const e = effectOf(cat, v);
      if (e && ids.includes(e.id)) selected = e.id;
      continue;
    }
    let target: EffectMeta | undefined;
    let key = k;
    const dot = k.indexOf(".");
    if (dot > 0) {
      const e = effectOf(cat, k.slice(0, dot));
      if (e) {
        // a setting of an effect that is not in the stack (it was dropped or refused): left out
        if (!ids.includes(e.id)) continue;
        target = e;
        key = k.slice(dot + 1);
      }
    }
    // a key with no id: the first effect of the stack that has a setting of that name (`#A13?track=0.6`)
    target ??= inStack.find((e) => e.params.some((p) => p.key === key));
    const p = target?.params.find((x) => x.key === key);
    const c = p ? coerce(p, v) : null;
    if (target && p && c !== null) params[target.id][p.key] = c;
  }
  return {
    screen: { ids, selected: selected ?? ids[ids.length - 1] ?? null, params, footage: fitFootage(cat, ids, footage) },
    whys,
  };
};

// ---------------------------------------------------------------------------------- the quality
/**
 * How large the page draws, from its query, read once at load by both sides: `w` the engine's
 * canvas width, `k` the reel side's scale. Smaller draws fewer pixels. Standard gives neither.
 * Anything else in the query is left as it is.
 *
 * `s` is no option's: the engine's signal is the films' whatever the canvas (the films' shaders fix
 * the snow's grain, the glitch's blocks and other sizes in signal pixels, so it cannot be scaled
 * without changing the picture), and no side reads it. It is still one of the quality's keys, so
 * that an address that carries it (made when Fast and Light gave it) reads as custom, and choosing
 * an option drops it.
 */
export type QualityId = "fast" | "light" | "standard" | "sharp";
export const QUALITY_KEYS = ["w", "k", "s"] as const;
type QualityKey = (typeof QUALITY_KEYS)[number];
export type QualityDef = { id: QualityId; name: string; width: number; height: number; query: Partial<Record<QualityKey, string>> };
export const QUALITIES: readonly QualityDef[] = [
  { id: "fast", name: "Fast", width: 640, height: 360, query: { w: "640", k: "0.25" } },
  { id: "light", name: "Light", width: 960, height: 540, query: { w: "960", k: "0.375" } },
  { id: "standard", name: "Standard", width: 1280, height: 720, query: {} },
  { id: "sharp", name: "Sharp", width: 1920, height: 1080, query: { w: "1920", k: "1" } },
];
/** As the dropdown shows it: `Fast · 640 × 360`. */
export const qualityLabel = (q: QualityDef) => `${q.name} · ${q.width} × ${q.height}`;

/** The parts of a query (`?a=1&b=2`, or without its `?`), each with its key decoded. */
const queryParts = (search: string) =>
  search
    .replace(/^\?/, "")
    .split("&")
    .filter(Boolean)
    .map((part) => {
      const eq = part.indexOf("=");
      const raw = eq < 0 ? part : part.slice(0, eq);
      const value = eq < 0 ? "" : part.slice(eq + 1);
      const dec = (t: string) => {
        try {
          return decodeURIComponent(t.replace(/\+/g, " "));
        } catch {
          return t;
        }
      };
      return { part, key: dec(raw), value: dec(value) };
    });
const isQualityKey = (k: string): k is QualityKey => (QUALITY_KEYS as readonly string[]).includes(k);

/**
 * Which quality a query asks for: the one whose keys it gives, with the same values (as numbers:
 * `k=.25` is Fast's `k=0.25`), and none of the others; "custom" for anything else (a key given
 * twice, a value of no option, a mix).
 */
export const qualityOf = (search: string): QualityId | "custom" => {
  const given = new Map<QualityKey, string>();
  for (const { key, value } of queryParts(search)) {
    if (!isQualityKey(key)) continue;
    if (given.has(key)) return "custom";
    given.set(key, value);
  }
  const same = (a: string, b: string) => a.trim() !== "" && Number(a) === Number(b);
  for (const q of QUALITIES) {
    const want = Object.entries(q.query) as [QualityKey, string][];
    if (want.length !== given.size) continue;
    if (want.every(([k, v]) => given.has(k) && same(given.get(k)!, v))) return q.id;
  }
  return "custom";
};

/** The query for a quality: its own keys (in the order w, k) after everything else the query had, as it was (less any `s`). "" for none. */
export const withQuality = (search: string, id: QualityId): string => {
  const q = QUALITIES.find((x) => x.id === id);
  const kept = queryParts(search)
    .filter(({ key }) => !isQualityKey(key))
    .map(({ part }) => part);
  const own = QUALITY_KEYS.filter((k) => q?.query[k] !== undefined).map((k) => `${k}=${q!.query[k]}`);
  const all = [...kept, ...own];
  return all.length ? `?${all.join("&")}` : "";
};

// ---------------------------------------------------------------------------------- the export
/**
 * The size of a file whose long side is `long` (one of EXPORT_SIZES) for a picture of this shape
 * (width over height): the short side follows the shape, rounded to even (never under 2).
 */
export const exportSize = (long: number, aspect: number): { width: number; height: number } => {
  const a = Number.isFinite(aspect) && aspect > 0 ? aspect : 16 / 9;
  const even = (x: number) => Math.max(2, 2 * Math.round(x / 2));
  return a >= 1 ? { width: even(long), height: even(long / a) } : { width: even(long * a), height: even(long) };
};

/** The long side the current quality draws at (its width), for the export's first size. */
export const qualityLong = (id: QualityId | "custom") => (QUALITIES.find((q) => q.id === id) ?? QUALITIES.find((q) => q.id === "standard")!).width;

/** Seconds as a clock: "0:04.0", "1:02.5" (tenths, rounded down so that the end of a stretch never reads past it). */
export const clock = (s: number) => {
  const t = Math.max(0, Math.floor((Number.isFinite(s) ? s : 0) * 10 + 1e-6) / 10);
  const m = Math.floor(t / 60);
  const rest = t - m * 60;
  return `${m}:${rest < 10 ? "0" : ""}${rest.toFixed(1)}`;
};

/** A length in words for a limit: "2 MIN", "90 S", "1 MIN 30 S" (the page sets it in capitals). */
export const lengthWords = (s: number) => {
  const m = Math.floor(s / 60),
    r = Math.round(s - m * 60);
  return m && r ? `${m} min ${r} s` : m ? `${m} min` : `${r} s`;
};

/** Bytes as the export panel shows them: "840 KB", "2.4 MB". */
export const bytesWords = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1048576).toFixed(1)} MB`);

/** Time left as words: "ABOUT 0:42 LEFT" without the words: "0:42" (whole seconds, at least 0:01). */
export const timeLeft = (s: number) => {
  const t = Math.max(1, Math.ceil(s));
  const m = Math.floor(t / 60);
  const r = t - m * 60;
  return `${m}:${r < 10 ? "0" : ""}${r}`;
};
