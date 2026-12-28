import { defaultChoreographer, fly, type Choreographer, type Flight, type InFlight } from "./animate.ts";
import { layeredMatcher } from "./matchers.ts";
import { readTree, type ReadResult } from "./read.ts";
import type { Matcher, Pair } from "./types.ts";

export interface TransformOptions {
  matcher?: Matcher;
  choreograph?: Choreographer;
  /** "auto" follows the user's reduced-motion setting, which gets a plain fade. */
  motion?: "auto" | "full" | "reduced";
}

export interface Timings {
  readFrom: number;
  /** Swapping the elements and the browser's style and layout work for the new view. */
  layout: number;
  readTo: number;
  match: number;
  /** Creating the copies and their animations. */
  start: number;
}

export interface Transformation {
  pairs: Pair[];
  /** null when motion is reduced, as nothing is read or matched. */
  detail: { from: ReadResult; to: ReadResult; timings: Timings } | null;
  finished: Promise<void>;
  settle(): void;
}

const flights = new WeakMap<Element, Flight>();
const defaultMatcher = layeredMatcher();

/**
 * Replaces `from` with `to` and animates the difference. `to` is live at once.
 * Transforming a view that is still arriving picks up from where it is on screen.
 */
export function transform(from: HTMLElement, to: HTMLElement, options: TransformOptions = {}): Transformation {
  const { matcher = defaultMatcher, choreograph = defaultChoreographer, motion = "auto" } = options;
  if (!from.isConnected || !from.parentElement) throw new Error("dom-transform: `from` must be in the page");
  if (from === to || from.contains(to) || to.contains(from)) {
    throw new Error("dom-transform: `from` and `to` must be separate elements");
  }

  if (motion === "reduced" || (motion === "auto" && matchMedia("(prefers-reduced-motion: reduce)").matches)) {
    flights.get(from)?.settle();
    from.replaceWith(to);
    const fade = to.animate({ opacity: [0, 1] }, { duration: 150 });
    return { pairs: [], detail: null, finished: fade.finished.then(() => {}, () => {}), settle: () => fade.finish() };
  }

  const marks = [performance.now()];
  const mark = () => marks.push(performance.now());

  const midFlight = flights.get(from)?.interrupt();
  const before = readTree(from);
  if (midFlight) before.sources.forEach((source, i) => overlay(before, i, midFlight.get(source)));
  mark();

  const focused = document.activeElement;
  from.replaceWith(to);
  to.getBoundingClientRect(); // forces layout now, so its cost is not counted as reading
  mark();

  const after = readTree(to);
  mark();

  const pairs = matcher(before.tree, after.tree);
  mark();

  const flight = fly(before, after, pairs, choreograph);
  mark();
  flights.set(to, flight);

  // Losing focus would send keyboard and screen reader users back to the top of the page.
  const focusedIndex = focused ? before.sources.indexOf(focused) : -1;
  const partner = focusedIndex > 0 ? pairs.find((p) => p.from === focusedIndex) : undefined;
  if (partner) (after.sources[partner.to] as HTMLElement).focus?.({ preventScroll: true });

  // Someone acting on the new view should see it, not its animation.
  const events = ["pointerdown", "keydown"] as const;
  for (const type of events) to.addEventListener(type, flight.settle, { capture: true });
  flight.finished.then(() => {
    for (const type of events) to.removeEventListener(type, flight.settle, { capture: true });
    if (flights.get(to) === flight) flights.delete(to);
  });

  const [readFrom, layout, readTo, match, start] = marks.slice(1).map((t, i) => t - marks[i]);
  return {
    pairs,
    detail: { from: before, to: after, timings: { readFrom, layout, readTo, match, start } },
    finished: flight.finished,
    settle: flight.settle,
  };
}

function overlay(view: ReadResult, index: number, state: InFlight | undefined): void {
  if (state) Object.assign(view.paints[index], state);
}
