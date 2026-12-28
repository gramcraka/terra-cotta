import { BOX, pick, type Content, type Paint, type ReadResult, type Styles } from "./read.ts";
import type { NodeSnapshot, Pair, Rect } from "./types.ts";

export type Change =
  | { type: "move"; from: NodeSnapshot; to: NodeSnapshot; pair: Pair }
  | { type: "enter"; to: NodeSnapshot }
  | { type: "exit"; from: NodeSnapshot };

export interface Timing {
  duration: number;
  delay?: number;
  easing?: string;
}

/** Decides the timing of each node from how it was matched. Swappable, like the matcher. */
export type Choreographer = (change: Change) => Timing;

export const defaultChoreographer: Choreographer = ({ type }) => {
  if (type === "exit") return { duration: 160, easing: "ease-out" };
  if (type === "enter") return { duration: 260, delay: 140, easing: "ease-out" };
  return { duration: 420, easing: "cubic-bezier(.3, 0, .1, 1)" };
};

export interface Flight {
  /** Resolves once the real view is showing, whether by arriving, settling or being replaced. */
  finished: Promise<void>;
  /** Jump to the end. */
  settle(): void;
  /** Stop, and report how each node looks right now so another flight can start from there. */
  interrupt(): Map<Node, InFlight>;
}

export type InFlight = Pick<Paint, "opacity" | "box" | "content">;

interface Stay {
  source: Node;
  paint: Paint;
  box?: HTMLElement;
  content?: HTMLElement;
}

/**
 * Draws the change with flat copies above the real view. The real view is already in
 * place underneath: transparent, but laid out, focusable and clickable. Flat copies avoid
 * the distortion that nested, scaled elements cause.
 */
export function fly(from: ReadResult, to: ReadResult, pairs: Pair[], choreograph: Choreographer): Flight {
  const root = to.sources[0] as HTMLElement;
  const layer = document.createElement("tc-ghosts");
  layer.setAttribute("aria-hidden", "true");
  layer.inert = true;
  layer.style.cssText =
    "all:initial;position:absolute;left:0;top:0;width:0;height:0;margin:0;pointer-events:none;z-index:2147483647";
  root.after(layer);
  const origin = layer.getBoundingClientRect();

  const animations: Animation[] = [];
  const stays: Stay[] = [];
  /** Copies on their way out. They finish even if the flight is interrupted. */
  const leaving = new Set<HTMLElement>();

  const place = (ghost: HTMLElement) => {
    Object.assign(ghost.style, {
      position: "absolute", left: "0", top: "0", margin: "0", boxSizing: "border-box", transformOrigin: "0 0",
      ...(ghost.style.display ? {} : { display: "block" }),
    });
    return ghost;
  };
  const animate = (ghost: HTMLElement, first: Styles, last: Styles, timing: Timing) => {
    Object.assign(ghost.style, last);
    const changed = Object.keys(last).filter((name) => first[name] !== last[name]);
    if (!changed.length) return;
    const frames = [first, last].map((s) => Object.fromEntries(changed.map((name) => [name, s[name]])));
    animations.push(ghost.animate(frames, { fill: "both", ...timing }));
  };
  /**
   * The copy is laid out where it `rests` and transformed from there, because browsers
   * snap laid-out text to whole pixels but not transformed text. Without this, text
   * shifts by a fraction of a pixel when the real view takes over.
   */
  const run = (ghost: HTMLElement, first: Frame, last: Frame, timing: Timing, rests: "first" | "last" = "last") => {
    const rest = rests === "first" ? first : last;
    ghost.style.left = `${rest.x - origin.x}px`;
    ghost.style.top = `${rest.y - origin.y}px`;
    const styles = ({ x, y, scale, styles }: Frame) => ({
      ...styles,
      transform: `translate(${x - rest.x}px, ${y - rest.y}px) scale(${scale})`,
    });
    animate(ghost, styles(first), styles(last), timing);
  };

  const boxGhost = (paint: Paint, media = paint.box!.build) => {
    const ghost = place(document.createElement("tc-ghost"));
    if (media) ghost.append(media());
    if (media) ghost.style.overflow = "hidden";
    return ghost;
  };
  const boxFrame = ({ box, clip, opacity }: Paint, rect = box!.rect, shownAt = opacity): Frame => ({
    x: rect.x,
    y: rect.y,
    scale: 1,
    styles: {
      width: `${rect.width}px`,
      height: `${rect.height}px`,
      opacity: `${shownAt}`,
      clipPath: inset(clip, rect.x, rect.y, rect.width, rect.height, 1),
      ...box!.style,
    },
  });
  /** The clone of `content`, drawn so its text starts at `at` with the given font size. */
  const contentFrame = (content: Content, paint: Paint, at: Rect, fontSize: number, opacity: number, color: string): Frame => {
    const scale = fontSize / content.fontSize;
    const x = at.x - content.offsetX * scale;
    const y = at.y - content.offsetY * scale;
    const clipPath = inset(paint.clip, x, y, content.width, content.height, scale);
    return { x, y, scale, styles: { opacity: `${opacity}`, color, clipPath } };
  };
  const contentGhost = (content: Content) => {
    const ghost = place(content.build());
    ghost.style.width = `${content.width}px`;
    ghost.style.height = `${content.height}px`;
    return ghost;
  };
  const shown = (content: Content) => content.fontSize * content.scale;

  /** Fades a node, carried along by the nearest paired ancestor so it doesn't detach from it. */
  const fade = (paint: Paint, timing: Timing, direction: "in" | "out", ride: Ride | null): HTMLElement[] => {
    const made: HTMLElement[] = [];
    const add = (ghost: HTMLElement, frameAt: (dx: number, dy: number) => Frame) => {
      const seen = { opacity: frameAt(0, 0).styles.opacity };
      const gone = { opacity: "0" };
      // Fading and moving have their own timings, so they are separate animations.
      const moving = (frame: Frame): Frame => {
        const { opacity: _, ...styles } = frame.styles;
        return { ...frame, styles };
      };
      const still = moving(frameAt(0, 0));
      const away = ride ? moving(frameAt(ride.dx, ride.dy)) : still;
      if (direction === "in") {
        run(ghost, away, still, ride?.timing ?? timing);
        animate(ghost, gone, seen, timing);
      } else {
        run(ghost, still, away, ride?.timing ?? timing, "first");
        animate(ghost, seen, gone, timing);
      }
      made.push(ghost);
    };
    if (paint.box) add(boxGhost(paint), (dx, dy) => boxFrame(paint, shift(paint.box!.rect, dx, dy)));
    const c = paint.content;
    if (c) add(contentGhost(c), (dx, dy) => contentFrame(c, paint, shift(c.rect, dx, dy), shown(c), paint.opacity, c.color));
    return made;
  };

  const fromPair = new Map(pairs.map((p) => [p.from, p]));
  const toPair = new Map(pairs.map((p) => [p.to, p]));
  const rectBefore = (i: number) => from.paints[i].box?.rect ?? from.tree.nodes[i].rect;
  /** How the nearest paired ancestor moves, seen from the side the node is on. */
  const rideOf = (node: NodeSnapshot, side: "from" | "to"): Ride | null => {
    const { nodes } = side === "from" ? from.tree : to.tree;
    for (let up = node.parent; up > 0; up = nodes[up].parent) {
      const pair = side === "from" ? fromPair.get(up) : toPair.get(up);
      if (!pair) continue;
      const a = rectBefore(pair.from);
      const b = to.tree.nodes[pair.to].rect;
      const sign = side === "from" ? 1 : -1;
      const timing = choreograph({ type: "move", from: from.tree.nodes[pair.from], to: to.tree.nodes[pair.to], pair });
      return { dx: sign * (b.x - a.x), dy: sign * (b.y - a.y), timing };
    }
    return null;
  };
  const drawn: { order: number; ghosts: HTMLElement[] }[] = [];

  for (const node of to.tree.nodes) {
    const paint = to.paints[node.index];
    const stay: Stay = { source: to.sources[node.index], paint };
    const pair = toPair.get(node.index);
    if (!pair) {
      const ghosts = fade(paint, choreograph({ type: "enter", to: node }), "in", rideOf(node, "to"));
      if (paint.box) stay.box = ghosts[0];
      if (paint.content) stay.content = ghosts.at(-1);
      stays.push(stay);
      drawn.push({ order: node.index, ghosts });
      continue;
    }

    const oldNode = from.tree.nodes[pair.from];
    const old = from.paints[pair.from];
    const timing = choreograph({ type: "move", from: oldNode, to: node, pair });
    const ghosts: HTMLElement[] = [];

    if (paint.box || old.box) {
      const ghost = paint.box ? boxGhost(paint) : place(document.createElement("tc-ghost"));
      // A side without a box borrows the other's look, faded out, at its own place.
      const first = old.box ? boxFrame(old) : boxFrame(paint, oldNode.rect, 0);
      const last = paint.box ? boxFrame(paint) : boxFrame(old, node.rect, 0);
      // Form fields draw their own box, so one side may lack styles that the other has.
      first.styles = { ...last.styles, ...first.styles };
      last.styles = { ...first.styles, ...last.styles };
      const swapsImage = first.styles.backgroundImage !== last.styles.backgroundImage;
      const swapsMedia = old.box?.build && !(paint.box?.build && isSameMedia(oldNode, node));
      if (swapsImage || swapsMedia) {
        const under = document.createElement("tc-ghost");
        under.style.cssText = "position:absolute;inset:0;overflow:hidden;border-radius:inherit";
        if (swapsImage) Object.assign(under.style, only(old.box?.style ?? {}, /^background(Image|Size|Pos|Rep)/));
        if (swapsMedia) under.append(old.box!.build!());
        ghost.append(under);
        animations.push(under.animate({ opacity: [1, 0] }, { fill: "both", ...timing }));
      }
      if (swapsImage) first.styles.backgroundImage = last.styles.backgroundImage; // can't be blended, so the copy above fades
      run(ghost, first, last, timing);
      ghosts.push(ghost);
      if (paint.box) stay.box = ghost;
    }

    // Text on one side only stays with the middle of its node.
    const before = rectBefore(pair.from);
    const dx = node.rect.x + node.rect.width / 2 - before.x - before.width / 2;
    const dy = node.rect.y + node.rect.height / 2 - before.y - before.height / 2;
    const a = old.content;
    const b = paint.content;
    if (a && b && oldNode.text === node.text && a.lines === b.lines) {
      const ghost = contentGhost(b);
      run(ghost, contentFrame(b, old, a.rect, shown(a), old.opacity, a.color), contentFrame(b, paint, b.rect, b.fontSize, paint.opacity, b.color), timing);
      ghosts.push(ghost);
      stay.content = ghost;
    } else {
      if (a) {
        const ghost = contentGhost(a);
        const end = b ? contentFrame(a, paint, b.rect, b.fontSize, 0, b.color) : contentFrame(a, paint, shift(a.rect, dx, dy), shown(a), 0, a.color);
        run(ghost, contentFrame(a, old, a.rect, shown(a), old.opacity, a.color), end, timing, "first");
        leaving.add(ghost);
        ghosts.push(ghost);
      }
      if (b) {
        const ghost = contentGhost(b);
        const start = a ? contentFrame(b, old, a.rect, shown(a), 0, a.color) : contentFrame(b, paint, shift(b.rect, -dx, -dy), b.fontSize, 0, b.color);
        run(ghost, start, contentFrame(b, paint, b.rect, b.fontSize, paint.opacity, b.color), timing);
        ghosts.push(ghost);
        stay.content = ghost;
      }
    }
    stays.push(stay);
    drawn.push({ order: node.index, ghosts });
  }

  // Exits keep their depth: above what they covered, and below any part of them that lives on.
  const firstKept = new Map<number, number>();
  for (let i = from.tree.nodes.length - 1; i > 0; i--) {
    const kept = Math.min(fromPair.get(i)?.to ?? Infinity, firstKept.get(i) ?? Infinity);
    const { parent } = from.tree.nodes[i];
    firstKept.set(parent, Math.min(kept, firstKept.get(parent) ?? Infinity));
  }
  let under = 0;
  for (const node of from.tree.nodes) {
    const pair = fromPair.get(node.index);
    if (pair) {
      under = pair.to;
      continue;
    }
    const ghosts = fade(from.paints[node.index], choreograph({ type: "exit", from: node }), "out", rideOf(node, "from"));
    for (const ghost of ghosts) leaving.add(ghost);
    const kept = firstKept.get(node.index) ?? Infinity;
    drawn.push({ order: Number.isFinite(kept) ? kept - 0.5 : under + 0.5, ghosts });
  }
  drawn.sort((x, y) => x.order - y.order);
  layer.append(...drawn.flatMap((d) => d.ghosts));

  // An animation, unlike an inline style, leaves the element untouched and wins over its CSS transitions.
  const hold = root.animate({ opacity: [0, 0] }, { fill: "both", duration: 0 });

  let done: () => void;
  const finished = new Promise<void>((resolve) => (done = resolve));
  let landed = false;
  const land = () => {
    if (landed) return;
    landed = true;
    hold.cancel();
    done();
  };
  Promise.allSettled(animations.map((a) => a.finished)).then(() => {
    layer.remove();
    land();
  });

  return {
    finished,
    settle() {
      layer.remove();
      land();
      for (const animation of animations) animation.cancel();
    },
    interrupt() {
      const state = new Map<Node, InFlight>();
      if (landed) return state;
      for (const stay of stays) state.set(stay.source, sample(stay));
      // Only now change anything, so that the reads above share one layout.
      for (const { box, content } of stays) {
        box?.remove();
        content?.remove();
      }
      land();
      // Anything left is on its way out, and goes with the layer when it is done.
      if (![...leaving].some((ghost) => ghost.isConnected)) layer.remove();
      return state;
    },
  };
}

interface Frame {
  x: number;
  y: number;
  scale: number;
  styles: Styles;
}

interface Ride {
  dx: number;
  dy: number;
  timing: Timing;
}

const shift = (rect: Rect, dx: number, dy: number): Rect => ({ ...rect, x: rect.x + dx, y: rect.y + dy });

function sample({ paint, box, content }: Stay): InFlight {
  const state: InFlight = { opacity: paint.opacity, box: null, content: null };
  if (box && paint.box) {
    const style = getComputedStyle(box);
    const { x, y, width, height } = box.getBoundingClientRect();
    state.opacity = Number(style.opacity);
    state.box = { rect: { x, y, width, height }, style: paint.box.build ? paint.box.style : pick(style, BOX), build: paint.box.build };
  }
  if (content && paint.content) {
    const c = paint.content;
    const style = getComputedStyle(content);
    const { x, y } = content.getBoundingClientRect();
    const scale = new DOMMatrixReadOnly(style.transform).a;
    state.opacity = Number(style.opacity);
    state.content = {
      ...c,
      scale,
      color: style.color,
      rect: { x: x + c.offsetX * scale, y: y + c.offsetY * scale, width: c.rect.width * scale, height: c.rect.height * scale },
    };
  }
  return state;
}

/** Clip edges in the clone's own, unscaled space. Negative values leave room for shadows. */
function inset(clip: Paint["clip"], x: number, y: number, width: number, height: number, scale: number): string {
  if (!clip) return "inset(-999px round 0px)";
  const { rect, radius } = clip;
  const edges = [
    (rect.y - y) / scale,
    (x + width * scale - rect.x - rect.width) / scale,
    (y + height * scale - rect.y - rect.height) / scale,
    (rect.x - x) / scale,
  ];
  return `inset(${edges.map((e) => `${e.toFixed(2)}px`).join(" ")} round ${radius})`;
}

function only(styles: Styles, names: RegExp): Styles {
  return Object.fromEntries(Object.entries(styles).filter(([name]) => names.test(name)));
}

const isSameMedia = (a: NodeSnapshot, b: NodeSnapshot) => a.tag === b.tag && a.target === b.target && a.text === b.text;
