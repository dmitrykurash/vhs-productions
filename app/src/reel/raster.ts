/**
 * A mounted picture of the reel side made into one self-contained SVG document, which an <img> can
 * draw onto a canvas: the offline route of ./offline.tsx (a frame of a file is the page's own DOM,
 * rasterised by the browser, so it is the picture the page shows).
 *
 *   <svg width height>                       the file's size
 *     <style>                                 the rules that apply to the picture (./offline.tsx) and
 *                                             one class per texture (its data URL, once)
 *     <foreignObject>
 *       <div xmlns=XHTML>                     the picture, as it is mounted: every element with its
 *                                             own attributes and inline styles (React draws nothing
 *                                             with classes or stylesheets here), its SVG filters
 *                                             with it
 *
 * What a browser would fetch for an image is not fetched there (an image cannot load anything): every
 * address is made a data URL beforehand (collect, then serialise with what was fetched). A <canvas> or
 * <video> is an <img> of its picture. Ids are renamed in document order (r0, r1, ...) and every
 * reference with them, so the same picture is the same text, whatever React called its ids.
 */

export const XHTML = "http://www.w3.org/1999/xhtml";
export const SVG_NS = "http://www.w3.org/2000/svg";
export const XLINK = "http://www.w3.org/1999/xlink";

// --------------------------------------------------------------------------------- text

/** Characters XML does not allow at all. */
const BAD_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;
export const escAttr = (v: string) =>
  v.replace(BAD_XML, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/\t/g, "&#9;").replace(/\n/g, "&#10;").replace(/\r/g, "&#13;");
export const escText = (v: string) => v.replace(BAD_XML, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** An address that needs nothing fetched: a data URL, or a reference inside the document. */
export const isLocal = (url: string) => /^\s*(data:|#)/i.test(url);

/** Every url(...) in a CSS value, with its address (quotes taken off). */
const URL_RE = /url\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^)\s]*))\s*\)/g;
export const urlsIn = (css: string): string[] => {
  const out: string[] = [];
  for (const m of css.matchAll(URL_RE)) out.push(m[1] ?? m[2] ?? m[3] ?? "");
  return out;
};
const mapUrls = (css: string, f: (url: string) => string) => css.replace(URL_RE, (_all, a, b, c) => `url("${f(a ?? b ?? c ?? "")}")`);

/** The declarations of an inline style, split where a `;` is outside quotes and brackets: [property, value]. */
export const declarations = (style: string): [string, string][] => {
  const out: [string, string][] = [];
  let depth = 0, quote = "", start = 0;
  const push = (end: number) => {
    const d = style.slice(start, end);
    const colon = d.indexOf(":");
    if (colon > 0) out.push([d.slice(0, colon).trim().toLowerCase(), d.slice(colon + 1).trim()]);
  };
  for (let i = 0; i < style.length; i++) {
    const ch = style[i];
    if (quote) {
      if (ch === "\\") i++;
      else if (ch === quote) quote = "";
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "(") depth++;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    else if (ch === ";" && depth === 0) {
      push(i);
      start = i + 1;
    }
  }
  push(style.length);
  return out;
};

// --------------------------------------------------------------------------------- what a picture needs

/** A texture an element draws: its address, and the size it is drawn at, in px of the file. */
export type Need = { url: string; w: number; h: number };

/** An element's size on screen (its transforms and the boxes round it included). */
const sizeOf = (el: Element) => {
  const r = el.getBoundingClientRect();
  return { w: Math.max(1, r.width), h: Math.max(1, r.height) };
};

/** The px of a CSS length list ("380px 380px"), or null when it is not two lengths in px. */
const pxPair = (v: string): [number, number] | null => {
  const m = /^\s*(-?[\d.]+)px(?:\s+(-?[\d.]+)px)?\s*$/.exec(v);
  if (!m) return null;
  const a = Number(m[1]);
  return [a, m[2] === undefined ? a : Number(m[2])];
};

const elementsOf = (root: Element) => [root, ...Array.from(root.querySelectorAll("*"))];

/**
 * Every address under `root` that is not a data URL, with the largest size it is drawn at. An <img>
 * is drawn at its box; a background at its background-size (scaled as its box is), else at its box.
 */
export const needsOf = (root: Element): Need[] => {
  const needs = new Map<string, Need>();
  const want = (url: string, w: number, h: number) => {
    if (!url || isLocal(url)) return;
    const n = needs.get(url);
    if (n) {
      n.w = Math.max(n.w, w);
      n.h = Math.max(n.h, h);
    } else needs.set(url, { url, w, h });
  };
  for (const el of elementsOf(root)) {
    const name = el.localName;
    if (name === "img") {
      const box = sizeOf(el);
      want(el.getAttribute("src") ?? "", box.w, box.h);
    }
    if (name === "image" || name === "feImage" || name === "use") {
      const href = el.getAttribute("href") ?? el.getAttributeNS(XLINK, "href") ?? "";
      if (href && !isLocal(href)) {
        const box = sizeOf(el);
        want(href, box.w, box.h);
      }
    }
    const style = el.getAttribute("style");
    if (style && style.includes("url(")) {
      const decl = new Map(declarations(style));
      for (const [prop, value] of decl) {
        for (const url of urlsIn(value)) {
          if (isLocal(url)) continue;
          const box = sizeOf(el);
          let w = box.w, h = box.h;
          // a tiled background is drawn at its tile's size, scaled as the element is
          const tile = prop.startsWith("background") ? pxPair(decl.get("background-size") ?? "") : null;
          const own = el as HTMLElement;
          if (tile && own.offsetWidth > 0) {
            const s = box.w / own.offsetWidth;
            w = Math.abs(tile[0]) * s;
            h = Math.abs(tile[1]) * s;
          }
          want(url, w, h);
        }
      }
    }
    // an address in another attribute (fill="url(...)" of an image pattern, say)
    for (const a of Array.from(el.attributes)) {
      if (a.name === "style" || a.name === "src" || a.localName === "href") continue;
      if (a.value.includes("url(")) for (const url of urlsIn(a.value)) want(url, sizeOf(el).w, sizeOf(el).h);
    }
  }
  return [...needs.values()];
};

// --------------------------------------------------------------------------------- the document

export type Assets = {
  /** Data URL of every address (as needsOf gave it). */
  data: Map<string, string>;
  /** The picture of every <canvas> and <video> under the root, as a data URL. */
  pictures: Map<Element, string>;
};

export type DocOptions = {
  width: number;
  height: number;
  /** The rules that apply to the picture where it is mounted (box sizing, the plate rule). */
  css: string;
};

/** Properties that set others (a shorthand beside one of its parts makes the order matter). */
const SHORTHANDS: Record<string, string[]> = { inset: ["top", "right", "bottom", "left"] };
const overlaps = (props: string[]) =>
  props.some((a) => props.some((b) => a !== b && (b.startsWith(`${a}-`) || SHORTHANDS[a]?.includes(b))));
/** A style's declarations in one order (by property), unless a shorthand and one of its parts are both in it. */
const canonical = (decls: string[]) => {
  const props = decls.map((d) => d.slice(0, d.indexOf(":")));
  return overlaps(props) ? decls : [...decls].sort();
};

/** The HTML elements that have no end tag. Every empty element is written <x/>, which XML reads as it is. */
const own = (el: Element) => (el.namespaceURI === XHTML ? el.localName.toLowerCase() : el.localName);

/** An <img> holding a texture that can be a class instead: absolutely placed, with its box set in its style. */
const asTexture = (el: Element, style: [string, string][]) => {
  if (own(el) !== "img") return false;
  const d = new Map(style);
  return d.get("position") === "absolute" && d.has("width") && d.has("height") && !d.has("object-fit") && !d.has("object-position");
};

/**
 * The SVG document of the picture under `root` (an element `width` x `height`, placed at 0, 0), with
 * every address replaced by its data URL from `assets`. Throws if an address is missing from it.
 */
export const serialise = (root: Element, assets: Assets, opts: DocOptions): string => {
  const { width: W, height: H } = opts;
  const textures = new Map<string, string>();
  const textureClass = (url: string) => {
    let c = textures.get(url);
    if (!c) textures.set(url, (c = `t${textures.size}`));
    return c;
  };
  const dataOf = (url: string) => {
    if (isLocal(url)) return url.trim();
    const d = assets.data.get(url);
    if (d === undefined) throw new Error(`no data for ${url}`);
    return d;
  };

  // ids in document order, and every reference to them
  const ids = new Map<string, string>();
  for (const el of elementsOf(root)) {
    const id = el.getAttribute("id");
    if (id && !ids.has(id)) ids.set(id, `r${ids.size}`);
  }
  const ref = (url: string) => {
    const t = url.trim();
    if (t.startsWith("#")) return `#${ids.get(t.slice(1)) ?? t.slice(1)}`;
    return dataOf(t);
  };
  const css = (value: string) => (value.includes("url(") ? mapUrls(value, ref) : value);

  const parts: string[] = [];
  const write = (el: Element, parentNs: string) => {
    const ns = el.namespaceURI ?? XHTML;
    const picture = assets.pictures.get(el);
    let tag = own(el);
    const attrs: string[] = [];
    if (ns !== parentNs) attrs.push(`xmlns="${ns}"`);
    const style = declarations(el.getAttribute("style") ?? "");
    const classes: string[] = [];
    const extra: [string, string][] = [];
    if (picture !== undefined) {
      // a canvas or a video: an image of its picture, in the same box
      tag = "img";
      attrs.push(`src="${escAttr(picture)}"`);
      for (const a of ["width", "height"]) {
        const v = el.getAttribute(a) ?? (a === "width" ? String((el as HTMLCanvasElement).width ?? "") : String((el as HTMLCanvasElement).height ?? ""));
        if (v) attrs.push(`${a}="${escAttr(v)}"`);
      }
    }
    const texture = picture === undefined && asTexture(el, style) && !isLocal(el.getAttribute("src") ?? "") ? el.getAttribute("src") ?? "" : "";
    if (texture) {
      // an image of a texture: a box with the texture as its background, stretched over it as the image was
      tag = "div";
      classes.push(textureClass(texture));
      extra.push(["background-size", "100% 100%"], ["background-repeat", "no-repeat"]);
    }
    for (const a of Array.from(el.attributes)) {
      const name = a.name;
      if (picture !== undefined && name !== "style" && name !== "id") continue;
      if (/^on/i.test(name) || name === "srcset" || name === "loading" || name === "decoding" || name === "crossorigin") continue;
      if (texture && (name === "src" || name === "alt")) continue;
      if (name === "style") continue;
      if (name === "class") {
        classes.push(...a.value.split(/\s+/).filter(Boolean));
        continue;
      }
      let value = a.value;
      if (name === "id") value = ids.get(value) ?? value;
      else if (a.localName === "href" || name === "src") value = ref(value);
      else if (value.includes("url(")) value = css(value);
      const qname = a.namespaceURI === XLINK ? `xlink:${a.localName}` : name;
      attrs.push(`${qname}="${escAttr(value)}"`);
    }
    // the old xlink:href beside every href of an SVG image (as the View sets it: see ./index.tsx)
    if (ns === SVG_NS && (el.localName === "feImage" || el.localName === "image") && el.hasAttribute("href") && !el.hasAttributeNS(XLINK, "href")) {
      attrs.push(`xlink:href="${escAttr(ref(el.getAttribute("href") ?? ""))}"`);
    }
    const decls: string[] = [];
    for (const [prop, value] of style) {
      // a single texture as a background is its class
      if (prop === "background-image") {
        const urls = urlsIn(value);
        if (urls.length === 1 && !isLocal(urls[0]) && value.trim().startsWith("url(") && value.trim().endsWith(")")) {
          classes.push(textureClass(urls[0]));
          continue;
        }
      }
      decls.push(`${prop}: ${css(value)}`);
    }
    for (const [prop, value] of extra) decls.push(`${prop}: ${value}`);
    if (classes.length) attrs.push(`class="${escAttr(classes.join(" "))}"`);
    if (decls.length) attrs.push(`style="${escAttr(canonical(decls).join("; "))}"`);
    // attributes in one order (React adds an attribute where it first sets it, so the order says how a
    // picture was reached, not what it is); the namespace first
    attrs.sort((a, b) => (a.startsWith("xmlns=") ? -1 : b.startsWith("xmlns=") ? 1 : a < b ? -1 : a > b ? 1 : 0));
    const open = `<${tag}${attrs.length ? " " + attrs.join(" ") : ""}`;
    // the children (none for a picture or a texture); text as it is (only a <style> has any)
    const kids = picture !== undefined || texture ? [] : Array.from(el.childNodes).filter((k) => k.nodeType === 1 || ((k.nodeType === 3 || k.nodeType === 4) && k.nodeValue));
    if (!kids.length) {
      parts.push(`${open}/>`);
      return;
    }
    parts.push(`${open}>`);
    for (const k of kids) {
      if (k.nodeType === 1) write(k as Element, ns);
      else parts.push(escText(k.nodeValue ?? ""));
    }
    parts.push(`</${tag}>`);
  };
  write(root, XHTML);

  const rules = [opts.css, ...[...textures].map(([url, c]) => `.${c} { background-image: url("${dataOf(url)}"); }`)].join("\n");
  return (
    `<svg xmlns="${SVG_NS}" xmlns:xlink="${XLINK}" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">` +
    `<style>${escText(rules)}</style>` +
    `<foreignObject x="0" y="0" width="${W}" height="${H}">` +
    `<div xmlns="${XHTML}" style="position: relative; width: ${W}px; height: ${H}px; margin: 0px; padding: 0px; overflow: hidden; background-color: rgb(0, 0, 0);">` +
    parts.join("") +
    `</div></foreignObject></svg>`
  );
};

/** The document as an address an <img> loads: only % and # (and line ends) need escaping in a data URL. */
export const svgUrl = (svg: string) => `data:image/svg+xml;charset=utf-8,${svg.replace(/%/g, "%25").replace(/#/g, "%23").replace(/\n/g, "%0A").replace(/\r/g, "%0D")}`;
