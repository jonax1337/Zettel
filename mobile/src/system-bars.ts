type Side = "top" | "right" | "bottom" | "left";

/** Set by MainActivity on Android; iOS and the browser have no such bridge. */
type SystemBarsBridge = {
  /** The system bars in CSS pixels, as JSON. */
  insets(): string;
  useDarkIcons(dark: boolean): void;
};

declare global {
  interface Window {
    ZettelSystemBars?: SystemBarsBridge;
  }
}

const SIDES: readonly Side[] = ["top", "right", "bottom", "left"];

/** Copies the system bars Android reports into `--system-inset-*`; app.css takes the larger of them and `env(safe-area-inset-*)`. */
function applySystemInsets() {
  const bridge = window.ZettelSystemBars;
  if (!bridge) return;
  const insets = JSON.parse(bridge.insets()) as Record<Side, number>;
  for (const side of SIDES) {
    document.documentElement.style.setProperty(`--system-inset-${side}`, `${insets[side]}px`);
  }
}

export function followSystemInsets() {
  applySystemInsets();
  window.addEventListener("zettel-insets", applySystemInsets);
}

/** Dark status and navigation bar icons on a light page, light ones on a dark page. */
export function matchSystemBarIcons(theme: "light" | "dark") {
  window.ZettelSystemBars?.useDarkIcons(theme === "light");
}
