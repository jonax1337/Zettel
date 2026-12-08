/** Makes the browser ask before the tab closes or reloads: for as long as an upload or a restore runs, which a reload would cut off. Returns what takes it back. */
export function warnBeforeLeaving(): () => void {
  const warn = (event: BeforeUnloadEvent) => event.preventDefault();
  window.addEventListener("beforeunload", warn);
  return () => window.removeEventListener("beforeunload", warn);
}
