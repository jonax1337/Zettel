export const SEMVER: RegExp;
/** Negative, 0 or positive like `Array.sort` wants it; a release is newer than its own pre-releases. */
export function compareVersions(a: string, b: string): number;
export const isNewer: (candidate: string, current?: string) => boolean;
export const isNotOlder: (candidate: string, current?: string) => boolean;
