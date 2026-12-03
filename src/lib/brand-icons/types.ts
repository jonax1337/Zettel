import type { Snippet } from "svelte";
import type { SVGAttributes } from "svelte/elements";

export type IconWeight = "regular" | "fill";

/** Phosphor path data on the 256 grid, per weight. */
export type IconPaths = Readonly<Record<IconWeight, readonly string[]>>;

export type IconProps = SVGAttributes<SVGSVGElement> & {
  size?: number | string;
  color?: string;
  /** Draws the fill weight instead of regular, for an active state. */
  filled?: boolean;
  title?: string;
  children?: Snippet;
};
