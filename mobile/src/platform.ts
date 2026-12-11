/** The Android back button exists only there; iOS has no native app plugin behind it. */
export const isAndroid = /Android/i.test(navigator.userAgent);
