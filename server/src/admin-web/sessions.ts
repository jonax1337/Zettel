import { randomBytes } from "node:crypto";
import { digestOf } from "../constant-time";

export const SESSION_COOKIE = "__Host-zettel-admin";
export const MAX_SESSIONS = 20;
export const SESSION_IDLE_MS = 30 * 60_000;
export const SESSION_ABSOLUTE_MS = 12 * 60 * 60_000;

/** 32 random bytes as base64url. */
const SESSION_ID_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const COOKIE_ATTRIBUTES = "Path=/; Secure; HttpOnly; SameSite=Strict";

type Session = { csrf: string; createdAt: number; lastSeen: number; address: string };

/** What a request with a valid session gets to know about it. */
export type SessionInfo = { csrf: string; address: string };
export type NewSession = { id: string; csrf: string };

const newSecret = () => randomBytes(32).toString("base64url");
/** The key a session is stored under: the digest of its id, so a lookup never compares with a stored secret. */
const keyOf = (id: string) => digestOf(id).toString("hex");

/**
 * The sessions of the web administration (plan 3.4), in memory only: a restart signs everyone out. Times are
 * milliseconds passed in by the caller, like in `FailureLimiter` and `SetupLink`.
 */
export class SessionStore {
  private readonly sessions = new Map<string, Session>();

  get size(): number {
    return this.sessions.size;
  }

  /**
   * Login: a session under a new id, bound to `address`, and the id the request carried (if any) is gone, so a planted
   * id never becomes a signed-in one. The session used longest ago goes when the store is full.
   */
  signIn(address: string, now: number, carriedId: string | null): NewSession {
    if (carriedId !== null) this.revoke(carriedId);
    this.prune(now);
    if (this.sessions.size >= MAX_SESSIONS) this.evictLeastRecentlyUsed();
    return this.add({ csrf: newSecret(), createdAt: now, lastSeen: now, address });
  }

  /**
   * The session of `id` when it is valid at `now` and `address` is the one it was created from; every use counts as
   * activity. An id the server did not issue is nothing. A request from another address gets nothing and does not
   * keep the session alive, but does not end it either: a stolen id must not be a way to sign the owner out.
   */
  lookup(id: string | null, now: number, address: string): SessionInfo | null {
    if (id === null) return null;
    const session = this.sessions.get(keyOf(id));
    if (!session) return null;
    if (this.expired(session, now)) {
      this.revoke(id);
      return null;
    }
    if (session.address !== address) return null;
    session.lastSeen = now;
    return { csrf: session.csrf, address: session.address };
  }

  /** A new id and token for the same session (after a password change); its absolute lifetime does not restart. */
  rotate(id: string, now: number, address: string): NewSession | null {
    const session = this.sessions.get(keyOf(id));
    if (!session || this.expired(session, now) || session.address !== address) return null;
    this.sessions.delete(keyOf(id));
    return this.add({ ...session, csrf: newSecret(), lastSeen: now });
  }

  revoke(id: string): boolean {
    return this.sessions.delete(keyOf(id));
  }

  /** Ends every session; returns how many there were. */
  revokeAll(): number {
    const count = this.sessions.size;
    this.sessions.clear();
    return count;
  }

  /** Ends every session but `keepId`'s; returns how many it ended. */
  revokeOthers(keepId: string): number {
    const keep = keyOf(keepId);
    let ended = 0;
    for (const key of [...this.sessions.keys()]) {
      if (key === keep) continue;
      this.sessions.delete(key);
      ended++;
    }
    return ended;
  }

  private add(session: Session): NewSession {
    const id = newSecret();
    this.sessions.set(keyOf(id), session);
    return { id, csrf: session.csrf };
  }

  private expired(session: Session, now: number): boolean {
    return now - session.lastSeen >= SESSION_IDLE_MS || now - session.createdAt >= SESSION_ABSOLUTE_MS;
  }

  private prune(now: number): void {
    for (const [key, session] of this.sessions) if (this.expired(session, now)) this.sessions.delete(key);
  }

  private evictLeastRecentlyUsed(): void {
    let idle: { key: string; lastSeen: number } | undefined;
    for (const [key, { lastSeen }] of this.sessions) if (!idle || lastSeen < idle.lastSeen) idle = { key, lastSeen };
    if (idle) this.sessions.delete(idle.key);
  }
}

/** `Set-Cookie` for a session id: no `Max-Age`, so it ends with the browser session, and `__Host-` needs exactly these attributes. */
export const sessionCookie = (id: string) => `${SESSION_COOKIE}=${id}; ${COOKIE_ATTRIBUTES}`;

/** `Set-Cookie` that makes the browser drop the cookie; it keeps every attribute, or the browser would ignore it for a `__Host-` name. */
export const expiredSessionCookie = () => `${SESSION_COOKIE}=; ${COOKIE_ATTRIBUTES}; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT`;

/**
 * The session id in a `Cookie` header: the value of our cookie when there is exactly one of that name and it has
 * the shape of an id; other cookies are not looked at. A second cookie of our name (an attempt to plant one) is no session.
 */
export function sessionIdFromCookie(header: string | undefined): string | null {
  if (!header) return null;
  const prefix = `${SESSION_COOKIE}=`;
  const values = header
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.startsWith(prefix))
    .map((part) => part.slice(prefix.length));
  return values.length === 1 && SESSION_ID_PATTERN.test(values[0]) ? values[0] : null;
}
