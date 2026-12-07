// Preloaded into the bundle of main.ts (`node --import`): an error nothing catches, as an exception (`throw`) or as a
// promise nobody waits for (`reject`), in the first turn of the event loop, after main.ts has set up its log and while the
// server is still on its way up (zettel-host takes far longer than a millisecond), for the test of the fatal-error log.
const mode = process.env.CRASH_MODE;
setTimeout(() => {
  if (mode === "reject") void Promise.reject(new Error("abgelehnt von außen"));
  else throw new Error("geworfen von außen");
}, 1);
