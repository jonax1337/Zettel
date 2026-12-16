/** The Android back button exists only there; iOS has no native app plugin behind it. */
export const isAndroid = /Android/i.test(navigator.userAgent);

/** iPhone or iPad; an iPad's WebKit names itself a Mac, but a Mac has no touch screen. */
export const isIOS =
  /iPhone|iPad|iPod/i.test(navigator.userAgent) || (/Macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
