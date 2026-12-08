import { ApiError, createAdminApi } from "../api";
import type { AdminState } from "../contract";
import { SIGNED_OUT_NOTICE } from "./admin-state";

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

export const adminApi = createAdminApi(() => session.csrf, () => signOutLocally(SIGNED_OUT_NOTICE));

function apply(state: AdminState) {
  if (!state.passwordSet) session.phase = "no-password";
  else if (state.signedIn && state.csrf) {
    session.phase = "signed-in";
    session.csrf = state.csrf;
    session.notice = null;
  } else signOutLocally(session.notice);
}

/** Asks the server where this browser stands; also the way back after a login or a password change (the CSRF token rotates). */
export async function loadSession(): Promise<void> {
  try {
    apply(await adminApi.state());
  } catch (e) {
    session.message = e instanceof Error ? e.message : String(e);
    session.phase = e instanceof ApiError && e.code === "ADMIN_NOT_FROM_HERE" ? "blocked" : "failed";
  }
}

export async function signIn(password: string): Promise<void> {
  await adminApi.login(password);
  session.notice = null;
  await loadSession();
}

export async function signOut(): Promise<void> {
  try {
    await adminApi.logout();
  } finally {
    signOutLocally(null);
  }
}

/** The sessions are gone (all revoked, or the password changed elsewhere): back to the login with the reason. */
export const endSession = (notice: string): void => signOutLocally(notice);
