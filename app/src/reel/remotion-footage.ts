/**
 * "remotion" as Footage sees it in the editor (./dc/Footage.tsx;
 * ./esbuild-plugin.mjs points their import here): all of Remotion, but OffthreadVideo draws the
 * picture this effect treats (./source.tsx), which is the clip only when the effect is the first of
 * its stack.
 */
export * from "remotion";
export { SourceVideo as OffthreadVideo } from "./source";
