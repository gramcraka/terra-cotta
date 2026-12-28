/** Plain data only: a snapshot can be logged, stored as a fixture, or handed to WebAssembly. */

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * How a node paints.
 * - container: may paint a box; its children are separate nodes
 * - text: a run of text, moved as one unit
 * - media: replaced content such as an image, icon or form field
 */
export type NodeKind = "container" | "text" | "media";

export interface NodeSnapshot {
  /** Position in `TreeSnapshot.nodes`, which is in document order. */
  index: number;
  /** Index of the parent, or -1 for the root. Always lower than `index`. */
  parent: number;
  kind: NodeKind;
  tag: string;
  /** What the node is for: its ARIA role, or one implied by its tag. "" if it has none. */
  role: string;
  /** `data-tc-key`, or "" */
  key: string;
  id: string;
  /** Visible text, or the accessible name of media. Whitespace is collapsed. Empty for containers. */
  text: string;
  /** Where the node points: href, src, or a form field's name. */
  target: string;
  /** Relative to the viewport, in CSS pixels. */
  rect: Rect;
  /** Paints a background, border or shadow. */
  hasBox: boolean;
}

export interface TreeSnapshot {
  nodes: NodeSnapshot[];
  viewport: { width: number; height: number };
}

export interface Pair {
  from: number;
  to: number;
  /** 0 to 1. */
  score: number;
  /** What decided it, such as the pass name. For debugging and choreography. */
  reason: string;
}

/**
 * The swappable part. Any function of this shape can decide the mapping.
 * It must be synchronous (the browser would paint the new view in between),
 * and use each node at most once per side.
 */
export type Matcher = (from: TreeSnapshot, to: TreeSnapshot) => Pair[];
