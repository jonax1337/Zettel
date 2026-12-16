import { errorMessage } from "$lib/utils/error-message";
import { toast } from "$lib/ui/toast.svelte";
import { ApiError, createAdminApi, PASSWORD_MISSING_CODE } from "../api";
import type { AdminState } from "../contract";
import { COOKIE_NOT_KEPT, SIGNED_OUT_NOTICE, UPDATE_RESTART_NOTICE } from "./admin-state";
import { rememberUpdate, updateWasRunning } from "./update-memory";

export type SessionPhase = "loading" | "failed" | "blocked" | "no-password" | "signed-out" | "signed-in";

/** What the page knows of its session: where it is in the login, the CSRF token, and a note for the login screen. */
export const session = $state({
  phase: "loading" as SessionPhase,
  csrf: null as string | null,
  /** Why the login is showing: an expired session, a logout. */
  notice: null as string | null,
  /** The server's refusal text for the phases that carry one. */
  message: "",
  serverName: "",
});

function signOutLocally(notice: string | null) {
  session.phase = "signed-out";
  session.csrf = null;
  session.notice = notice;
}

/** A session that is gone while an update was running most likely went with the restart of the server, not with the clock. */
export const adminApi = createAdminApi(() => session.csrf, () => signOutLocally(updateWasRunning() ? UPDATE_RESTART_NOTICE : SIGNED_OUT_NOTICE));

function apply(state: AdminState) {
  if (!state.passwordSet) session.phase = "no-password";
  else if (state.signedIn && state.csrf) {
    session.phase = "signed-in";
    session.csrf = state.csrf;
    session.notice = null;
    rememberUpdate(false);
  } else signOutLocally(session.notice);
}

/** Asks the server where this browser stands; also the way back after a login or a password change (the CSRF token rotates). */
export async function loadSession(): Promise<void> {
  try {
    apply(await adminApi.state());
  } catch (e) {
    session.message = errorMessage(e);
    session.phase = e instanceof ApiError && e.code === "ADMIN_NOT_FROM_HERE" ? "blocked" : "failed";
  }
}

/**
 * Logs in and asks where the browser stands now. A server that has no password after all shows that screen instead;
 * a login the server accepted but the browser does not carry (a cookie it dropped) is said out loud, not answered
 * with the same login again. Throws what the login field shows.
 */
export async function signIn(password: string): Promise<void> {
  try {
    await adminApi.login(password);
  } catch (e) {
    if (e instanceof ApiError && e.code === PASSWORD_MISSING_CODE) return loadSession();
    throw e;
  }
  session.notice = null;
  await loadSession();
  if (session.phase === "signed-out") throw new Error(COOKIE_NOT_KEPT);
}

/** Ends the session on the server first: a logout that did not arrive leaves the session alive, so the page does not claim it is over. */
export async function signOut(): Promise<void> {
  try {
    await adminApi.logout();
  } catch (e) {
    // A 401 means the session was gone already, and the page has gone to the login by itself.
    if (session.phase === "signed-in") toast.error("Abmelden hat nicht geklappt", `${errorMessage(e)} Die Sitzung läuft weiter.`);
    return;
  }
  signOutLocally(null);
}

/** The sessions are gone (all revoked, or the password changed elsewhere): back to the login with the reason. */
export const endSession = (notice: string): void => signOutLocally(notice);
