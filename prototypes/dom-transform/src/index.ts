export { transform, type Timings, type Transformation, type TransformOptions } from "./transform.ts";
export { defaultChoreographer, type Change, type Choreographer, type Timing } from "./animate.ts";
export {
  defaultPasses,
  exhaustiveMatcher,
  keysOnlyMatcher,
  layeredMatcher,
  positionalMatcher,
  type LayeredOptions,
} from "./matchers.ts";
export * from "./passes.ts";
export { byContent, byFunction, byPosition, bySize, defaultSignals, explain, type ScorePart, type Side, type Signal } from "./signals.ts";
export { indexTree, type TreeIndex } from "./tree.ts";
export type * from "./types.ts";
