# DOM transform prototype

`transform(from, to)` replaces one element with another and animates the difference. It works out
which nodes in the two views are the same thing, with no setup in the markup.

It stands alone: standard DOM, TypeScript, no runtime dependencies, and nothing from Clay.

```ts
import { transform } from "./src/index.ts";

const { pairs, finished, settle } = transform(oldView, newView);
```

## Try it

Needs Node 22.18 or later.

```sh
npm install
npm run dev            # demo at http://localhost:5173
npm test               # matcher, in Node
npm run test:browser   # the whole thing in Chromium
npm run bench          # time per step
```

The last two need Playwright: `npm install --no-save playwright && npx playwright install chromium`.

## How it fits together

| Step | File | Replace it with |
| --- | --- | --- |
| Read each view into a plain snapshot | `src/read.ts` | |
| Decide which nodes match | `src/matchers.ts` | `matcher` option |
| Decide the timing of each node | `src/animate.ts` | `choreograph` option |
| Draw the change | `src/animate.ts` | |

A matcher is any function `(from: TreeSnapshot, to: TreeSnapshot) => Pair[]`. Snapshots are plain
data, so a matcher can be tested without a browser or call into WebAssembly. It must be synchronous.

The default, `layeredMatcher`, can also be changed in parts:

- **Signals** compare two nodes from 0 to 1: function, content, size and position. Add one, or change a weight.
- **Passes** run in order, most certain first: keys, identical subtrees, unique content, containers,
  then scored guesses. Add, remove or reorder them.
- **Threshold** is the lowest score that counts. Anything below it fades.

```ts
const sameShape: Signal = { name: "shape", weight: 1, compare: (a, b) => (a.hasBox === b.hasBox ? 1 : 0) };
transform(from, to, { matcher: layeredMatcher({ signals: [...defaultSignals, sameShape], threshold: 0.7 }) });
```

`data-tc-key="name"` on both sides forces a match, such as a button that opens into a dialog.

Three other matchers are included to compare against: `keysOnlyMatcher`, `positionalMatcher` and
`exhaustiveMatcher`, which is far too slow to ship.

## Measured

Medians from `npm run bench`, in headless Chromium in a cloud container. Compare them with each
other rather than with a real device.

| View | Read both | Layout | Match | Start animations | Total |
| --- | --- | --- | --- | --- | --- |
| Gallery, 30 nodes | 2.1 ms | 0.5 ms | 0.3 ms | 2.7 ms | 5.6 ms |
| Tiles, 992 nodes | 59.4 ms | 6.0 ms | 3.2 ms | 52.7 ms | 121.3 ms |

Matching alone, on synthetic lists: 2.5 ms for 1,000 nodes and 25 ms for 10,000. The exhaustive
matcher takes 215 ms for 1,000. So WebAssembly would speed up under 3% of the work at 1,000 nodes.
The time goes on reading styles and creating the animated copies.

## Behaviour worth knowing

- The new view is in the page at once, transparent under flat animated copies. It takes focus and
  clicks at its final layout. A press or key on it ends the animation.
- Transforming a view that is still arriving continues from what is on screen.
- Focus moves to the matching element. Copies are inert and hidden from assistive technology.
- With reduced motion set, views cross-fade and nothing is matched.
- Content that repeats within a parent is not guessed at. It fades unless its parent settles it.

## Limits

- `::before`, `::after` and list markers are not copied, so they appear when the animation ends.
- Stacking follows document order, not `z-index`.
- Mid-flight, iframes are blank and videos show their poster.
- Elements that are themselves rotated or skewed fly as their bounding box.
- Content after the view jumps to its new place, because the host changes height at once.
- About 1,000 visible nodes causes a noticeable pause before the first frame.
- The default weights were tuned on the six demo examples, which are also the test cases. Expect to
  retune them on real pages.
- Tested in Chromium only.
