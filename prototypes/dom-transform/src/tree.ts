import type { TreeSnapshot } from "./types.ts";

/** Facts the built-in passes derive from a snapshot. Kept out of the snapshot so that stays small. */
export interface TreeIndex {
  children: number[][];
  /** One past the last descendant: a subtree is the range [i, end[i]). */
  end: Int32Array;
  /** Equal for subtrees with the same structure, function and content. */
  hash: Float64Array;
  /** Whether anything in the subtree has text or a target. Blank boxes all look alike. */
  hasContent: Uint8Array;
  /** Distinct words of the text in the subtree. Empty for large containers, which are matched by their contents. */
  words: Set<string>[];
}

const MAX_WORDS_SUBTREE = 40;

export function indexTree(tree: TreeSnapshot): TreeIndex {
  const { nodes } = tree;
  const n = nodes.length;
  const children: number[][] = nodes.map(() => []);
  const end = new Int32Array(n);
  const hash = new Float64Array(n);
  const hasContent = new Uint8Array(n);
  const words: Set<string>[] = new Array(n);

  for (let i = 1; i < n; i++) children[nodes[i].parent].push(i);

  // Document order puts children after parents, so walking backwards is bottom-up.
  for (let i = n - 1; i >= 0; i--) {
    const node = nodes[i];
    const kids = children[i];
    end[i] = kids.length ? end[kids[kids.length - 1]] : i + 1;
    hasContent[i] = node.text || node.target || kids.some((k) => hasContent[k]) ? 1 : 0;
    hash[i] = hashString(
      [node.kind, node.tag, node.role, node.text, node.target, ...kids.map((k) => hash[k])].join("\u0000"),
    );
    words[i] = wordsOf(node.text);
    if (end[i] - i <= MAX_WORDS_SUBTREE) for (const k of kids) for (const word of words[k]) words[i].add(word);
  }

  return { children, end, hash, hasContent, words };
}

function wordsOf(text: string): Set<string> {
  return new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
}

/** cyrb53: 53 bits, so accidental collisions are not a practical concern. */
function hashString(value: string): number {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return 4294967296 * (2097151 & b) + (a >>> 0);
}
