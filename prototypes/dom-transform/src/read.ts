import type { NodeKind, NodeSnapshot, Rect, TreeSnapshot } from "./types.ts";

/** What is needed to redraw a node after its element has left the page. */
export interface Paint {
  /** Product of the opacity of the node and its ancestors. */
  opacity: number;
  /** Nearest scrolling or clipping area, if it cuts into this node. */
  clip: { rect: Rect; radius: string } | null;
  box: { rect: Rect; style: Styles; build: (() => Element) | null } | null;
  content: Content | null;
}

export interface Content {
  /** Bounds of the visible text. Text is lined up by this rather than by its element. */
  rect: Rect;
  /** From the clone's top left corner to `rect`'s, before scaling. */
  offsetX: number;
  offsetY: number;
  width: number;
  height: number;
  /** Text caught mid-flight is still scaled. Otherwise 1. */
  scale: number;
  fontSize: number;
  color: string;
  lines: number;
  build: () => HTMLElement;
}

export type Styles = Record<string, string>;

export interface ReadResult {
  tree: TreeSnapshot;
  /** The element (or loose text) behind each snapshot node. */
  sources: (Element | Text)[];
  paints: Paint[];
}

const BOX = [
  "backgroundColor", "backgroundImage", "backgroundSize", "backgroundPosition", "backgroundRepeat",
  "borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth",
  "borderTopStyle", "borderRightStyle", "borderBottomStyle", "borderLeftStyle",
  "borderTopColor", "borderRightColor", "borderBottomColor", "borderLeftColor",
  "borderTopLeftRadius", "borderTopRightRadius", "borderBottomRightRadius", "borderBottomLeftRadius",
  "boxShadow",
] as const;

const TEXT = [
  "color", "direction", "fontFamily", "fontFeatureSettings", "fontSize", "fontStretch", "fontStyle",
  "fontVariant", "fontVariationSettings", "fontWeight", "hyphens", "letterSpacing", "lineHeight",
  "overflowWrap", "textAlign", "textDecoration", "textShadow", "textTransform", "whiteSpace",
  "wordBreak", "wordSpacing",
] as const;

const INNER = [
  "display", "verticalAlign", "opacity",
  "marginTop", "marginRight", "marginBottom", "marginLeft",
  "paddingTop", "paddingRight", "paddingBottom", "paddingLeft",
] as const;

const SVG = ["fill", "fillRule", "stroke", "strokeWidth", "strokeLinecap", "strokeLinejoin", "strokeDasharray", "opacity"] as const;

const MEDIA = new Set(["img", "svg", "video", "canvas", "input", "select", "textarea", "progress", "meter", "iframe"]);
const FIELDS = new Set(["input", "select", "textarea", "progress", "meter"]);
const SKIPPED = new Set(["script", "style", "template", "noscript", "link", "meta", "br"]);
const PHRASING = new Set([
  "a", "abbr", "b", "bdi", "bdo", "br", "cite", "code", "data", "dfn", "em", "i", "kbd", "mark", "path", "q", "s", "samp",
  "small", "span", "strong", "sub", "sup", "svg", "time", "u", "var", "wbr",
]);

/**
 * Reads the parts of a view that are on or near the screen. Layout and styles
 * must be read before the view leaves the page, so this is the browser-bound step.
 */
export function readTree(root: HTMLElement): ReadResult {
  const viewport = { width: innerWidth, height: innerHeight };
  const nodes: NodeSnapshot[] = [];
  const sources: (Element | Text)[] = [];
  const paints: Paint[] = [];
  const range = document.createRange();

  const add = (
    node: Pick<NodeSnapshot, "parent" | "kind" | "text" | "rect" | "hasBox">,
    source: Element | Text,
    paint: Paint,
  ): number => {
    const index = nodes.length;
    const el = source instanceof Element ? source : null;
    nodes.push({
      index,
      ...node,
      tag: el ? el.localName : "#text",
      role: el ? roleOf(el) : "",
      key: el?.getAttribute("data-tc-key") ?? "",
      id: el?.id ?? "",
      target: el ? targetOf(el) : "",
    });
    sources.push(source);
    paints.push(paint);
    return index;
  };

  const visit = (el: Element, parent: number, parentOpacity: number, parentClip: Paint["clip"]): void => {
    const tag = el.localName;
    if (SKIPPED.has(tag)) return;
    const style = getComputedStyle(el);
    if (style.display === "none") return;
    const opacity = parentOpacity * Number(style.opacity);
    const rect = toRect(el.getBoundingClientRect());
    if (parent >= 0) {
      if (opacity === 0) return;
      // Empty elements may still hold visible children (display: contents, or all children positioned).
      if (rect.width && rect.height && isFar(rect, viewport)) return;
    }
    const visible = style.visibility === "visible";
    const clip = style.position === "fixed" ? null : parentClip;
    const kind: NodeKind = MEDIA.has(tag) ? "media" : isTextRun(el) ? "text" : "container";
    const hasBox = visible && rect.width > 0 && rect.height > 0 && paintsBox(style);

    const paint: Paint = { opacity, clip: cuts(clip, rect) ? clip : null, box: null, content: null };
    if (visible && kind === "media") {
      const field = FIELDS.has(tag);
      paint.box = { rect, style: field ? {} : pick(style, BOX), build: mediaBuilder(el, style, field) };
    } else if (hasBox) {
      paint.box = { rect, style: pick(style, BOX), build: null };
    }
    if (visible && kind === "text") {
      range.selectNodeContents(el);
      paint.content = readContent(el, style, rect, range);
    }

    const text = kind === "text" ? collapse(el.textContent) : kind === "media" ? nameOf(el) : "";
    const index = add({ parent, kind, text, rect, hasBox }, el, paint);
    if (kind !== "container") return;

    const childClip = style.overflowX === "visible" && style.overflowY === "visible" ? clip : clipFor(rect, style, clip);
    for (const child of el.childNodes) {
      if (child instanceof Element) {
        visit(child, index, opacity, childClip);
      } else if (child instanceof Text && visible && child.data.trim()) {
        range.selectNode(child);
        const box = toRect(range.getBoundingClientRect());
        if (!box.width || isFar(box, viewport)) continue;
        const content = readContent(child, style, rect, range);
        add({ parent: index, kind: "text", text: collapse(child.data), rect: box, hasBox: false }, child, {
          opacity,
          clip: cuts(childClip, box) ? childClip : null,
          box: null,
          content,
        });
      }
    }
  };

  visit(root, -1, 1, null);
  if (!nodes.length) throw new Error("dom-transform: the root is not displayed");
  return { tree: { nodes, viewport }, sources, paints };
}

function readContent(source: Element | Text, style: CSSStyleDeclaration, rect: Rect, range: Range): Content {
  const text = toRect(range.getBoundingClientRect());
  const fontSize = parseFloat(style.fontSize);
  const lineHeight = parseFloat(style.lineHeight) || text.height;
  const firstLine = range.getClientRects()[0]?.height ?? text.height;
  const lines = Math.max(1, Math.round((text.height - firstLine) / lineHeight) + 1);
  const styles = pick(style, TEXT);

  const px = (name: "paddingLeft" | "paddingRight" | "paddingTop" | "paddingBottom" | "borderLeftWidth" | "borderRightWidth" | "borderTopWidth" | "borderBottomWidth") =>
    parseFloat(style[name]) || 0;
  const inner: Rect = {
    x: rect.x + px("paddingLeft") + px("borderLeftWidth"),
    y: rect.y + px("paddingTop") + px("borderTopWidth"),
    width: rect.width - px("paddingLeft") - px("paddingRight") - px("borderLeftWidth") - px("borderRightWidth"),
    height: rect.height - px("paddingTop") - px("paddingBottom") - px("borderTopWidth") - px("borderBottomWidth"),
  };

  let x = text.x;
  // Line height adds space above the glyphs, which Chromium rounds down to a whole pixel.
  let y = text.y - Math.floor((lineHeight - firstLine) / 2);
  let { width, height } = text;
  const isElement = source instanceof Element;
  if (isElement && /flex|grid/.test(style.display) && source.childElementCount) {
    // An icon beside a label: keep the layout that placed them.
    ({ x, y, width, height } = inner);
    Object.assign(styles, pick(style, ["display", "alignItems", "justifyContent", "columnGap", "rowGap", "flexDirection"]));
  } else if (isElement && style.overflowX !== "visible" && (style.textOverflow === "ellipsis" || style.webkitLineClamp !== "none")) {
    ({ x, width } = inner);
    height = Math.min(height, inner.height);
    Object.assign(styles, pick(style, ["textOverflow", "webkitLineClamp"]), { overflow: "hidden" });
    if (style.webkitLineClamp !== "none") Object.assign(styles, { display: "-webkit-box", webkitBoxOrient: "vertical" });
    text.width = Math.min(text.width, inner.width);
    text.height = Math.min(text.height, inner.height);
  } else if (lines > 1) {
    ({ x, width } = inner);
  } else {
    // Rounding must never wrap a line that fitted in the page.
    if (!style.whiteSpace.startsWith("pre")) styles.whiteSpace = "nowrap";
    styles.textAlign = "start";
  }

  const parts = isElement && source.childElementCount ? cloneInner(source) : null;
  const value = source.textContent ?? "";
  return {
    rect: text,
    offsetX: text.x - x,
    offsetY: text.y - y,
    width,
    height,
    scale: 1,
    fontSize,
    color: style.color,
    lines,
    build() {
      const ghost = document.createElement("tc-ghost");
      Object.assign(ghost.style, styles);
      if (parts) ghost.append(parts.cloneNode(true));
      else ghost.textContent = value;
      return ghost;
    },
  };
}

/** Copies inline markup with its styles written inline, as page rules may not reach the copy. */
function cloneInner(source: Element): DocumentFragment {
  const fragment = document.createDocumentFragment();
  for (const child of source.childNodes) fragment.append(child.cloneNode(true));
  const originals = source.querySelectorAll("*");
  const copies = fragment.querySelectorAll<HTMLElement | SVGElement>("*");
  copies.forEach((copy, i) => {
    const style = getComputedStyle(originals[i]);
    clean(copy);
    if (originals[i] instanceof SVGElement) {
      Object.assign(copy.style, pick(style, SVG));
      if (copy.localName === "svg") {
        Object.assign(copy.style, pick(style, INNER), { width: style.width, height: style.height, flex: "none" });
      }
    } else {
      Object.assign(copy.style, pick(style, TEXT), pick(style, INNER), paintsBox(style) ? pick(style, BOX) : {});
    }
  });
  return fragment;
}

function mediaBuilder(el: Element, style: CSSStyleDeclaration, field: boolean): () => Element {
  const copy = el.cloneNode(true) as HTMLElement | SVGElement;
  clean(copy);
  if (el instanceof SVGElement) {
    const originals = el.querySelectorAll("*");
    copy.querySelectorAll<SVGElement>("*").forEach((part, i) => {
      clean(part);
      Object.assign(part.style, pick(getComputedStyle(originals[i]), SVG));
    });
    Object.assign(copy.style, pick(style, SVG), { color: style.color });
  }
  if (field) {
    Object.assign(copy.style, pick(style, TEXT), pick(style, BOX), pick(style, INNER), pick(style, ["appearance", "accentColor", "resize"]));
  }
  const { value, checked, selectedIndex } = el as HTMLInputElement & HTMLSelectElement;
  const objectFit = style.objectFit;
  const objectPosition = style.objectPosition;
  return () => {
    let node: Element = copy.cloneNode(true) as Element;
    if (el instanceof HTMLCanvasElement) {
      node = document.createElement("canvas");
      Object.assign(node, { width: el.width, height: el.height });
      (node as HTMLCanvasElement).getContext("2d")?.drawImage(el, 0, 0);
    } else if (el instanceof HTMLSelectElement) {
      (node as HTMLSelectElement).selectedIndex = selectedIndex;
    } else if (el instanceof HTMLInputElement && el.type !== "file") {
      Object.assign(node, { value, checked });
    } else if (el instanceof HTMLTextAreaElement) {
      (node as HTMLTextAreaElement).value = value;
    }
    Object.assign((node as HTMLElement).style, {
      position: "absolute", inset: "0", width: "100%", height: "100%", maxWidth: "none", maxHeight: "none",
      minWidth: "0", minHeight: "0", margin: "0", boxSizing: "border-box", display: "block", opacity: "1",
      transition: "none", animation: "none",
      ...(field ? {} : { objectFit, objectPosition, padding: "0", border: "0", borderRadius: "0", boxShadow: "none" }),
    });
    return node;
  };
}

/** A copy must not answer to the original's id, steal its radio group, or be matched later. */
function clean(copy: Element): void {
  for (const name of ["id", "name", "data-tc-key", "autofocus", "autoplay"]) copy.removeAttribute(name);
}

/** Has text of its own, and nothing inside but inline markup. */
function isTextRun(el: Element): boolean {
  let hasText = false;
  for (const child of el.childNodes) if (child instanceof Text && child.data.trim()) hasText = true;
  if (!hasText) return false;
  for (const child of el.getElementsByTagName("*")) {
    if (!PHRASING.has(child.localName) && !child.closest("svg")) return false;
  }
  return true;
}

function paintsBox(style: CSSStyleDeclaration): boolean {
  if (style.backgroundImage !== "none" || style.boxShadow !== "none") return true;
  if (!isClear(style.backgroundColor)) return true;
  return (["Top", "Right", "Bottom", "Left"] as const).some(
    (edge) => parseFloat(style[`border${edge}Width`]) > 0 && !isClear(style[`border${edge}Color`]),
  );
}

const isClear = (color: string) => color === "transparent" || /[,/] ?0\)$/.test(color) && /rgba|\//.test(color);

function clipFor(rect: Rect, style: CSSStyleDeclaration, outer: Paint["clip"]): Paint["clip"] {
  if (!outer) return { rect, radius: style.borderRadius || "0px" };
  const x = Math.max(rect.x, outer.rect.x);
  const y = Math.max(rect.y, outer.rect.y);
  const right = Math.min(rect.x + rect.width, outer.rect.x + outer.rect.width);
  const bottom = Math.min(rect.y + rect.height, outer.rect.y + outer.rect.height);
  return { rect: { x, y, width: Math.max(0, right - x), height: Math.max(0, bottom - y) }, radius: style.borderRadius || "0px" };
}

/** False when the node sits well inside the clip, corners included. */
function cuts(clip: Paint["clip"], rect: Rect): boolean {
  if (!clip) return false;
  const r = parseFloat(clip.radius) || 0;
  return (
    rect.x < clip.rect.x + r ||
    rect.y < clip.rect.y + r ||
    rect.x + rect.width > clip.rect.x + clip.rect.width - r ||
    rect.y + rect.height > clip.rect.y + clip.rect.height - r
  );
}

/** More than half a screen away: it would never be seen in flight. */
function isFar(rect: Rect, viewport: { width: number; height: number }): boolean {
  const mx = viewport.width / 2;
  const my = viewport.height / 2;
  return rect.x + rect.width < -mx || rect.x > viewport.width + mx || rect.y + rect.height < -my || rect.y > viewport.height + my;
}

const IMPLIED_ROLES: Record<string, string> = {
  article: "article", aside: "complementary", button: "button", dialog: "dialog", form: "form",
  h1: "heading", h2: "heading", h3: "heading", h4: "heading", h5: "heading", h6: "heading",
  img: "img", svg: "img", li: "listitem", main: "main", nav: "navigation", ol: "list", ul: "list", p: "paragraph",
  section: "region", select: "combobox", table: "table", tbody: "rowgroup", thead: "rowgroup",
  td: "cell", th: "columnheader", tr: "row", textarea: "textbox", dt: "term", dd: "definition",
};

const INPUT_ROLES: Record<string, string> = {
  checkbox: "checkbox", radio: "radio", range: "slider", number: "spinbutton", search: "searchbox",
  button: "button", submit: "button", reset: "button",
};

function roleOf(el: Element): string {
  const explicit = el.getAttribute("role");
  if (explicit) return explicit.trim().split(/\s+/)[0];
  if (el instanceof HTMLInputElement) return INPUT_ROLES[el.type] ?? "textbox";
  if (el instanceof HTMLAnchorElement) return el.href ? "link" : "";
  return IMPLIED_ROLES[el.localName] ?? "";
}

function targetOf(el: Element): string {
  return el.getAttribute("href") ?? el.getAttribute("src") ?? (FIELDS.has(el.localName) ? (el.getAttribute("name") ?? "") : "");
}

function nameOf(el: Element): string {
  const label = el.getAttribute("aria-label") ?? el.getAttribute("alt") ?? (el as HTMLInputElement).labels?.[0]?.textContent;
  return collapse(label ?? el.getAttribute("placeholder"));
}

const collapse = (text: string | null) => (text ?? "").replace(/\s+/g, " ").trim();
const toRect = ({ x, y, width, height }: DOMRect): Rect => ({ x, y, width, height });

export function pick(style: CSSStyleDeclaration, names: readonly string[]): Styles {
  const out: Styles = {};
  for (const name of names) out[name] = (style as unknown as Styles)[name];
  return out;
}

export { BOX };
