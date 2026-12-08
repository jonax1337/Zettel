import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  expiredSessionCookie,
  MAX_SESSIONS,
  SESSION_ABSOLUTE_MS,
  SESSION_COOKIE,
  SESSION_IDLE_MS,
  SessionStore,
  sessionCookie,
  sessionIdFromCookie,
} from "./sessions";

const T0 = Date.UTC(2026, 11, 8, 12);
const SECOND = 1000;
const MINUTE = 60_000;
const ADDRESS = "192.168.1.20";

const signedIn = (store = new SessionStore(), now = T0) => ({ store, ...store.signIn(ADDRESS, now, null) });

describe("SessionStore", () => {
  it("issues 32 random bytes as base64url and a separate CSRF token", () => {
    const first = signedIn();
    const second = signedIn(first.store);

    expect(first.id).toMatch(/^[\w-]{43}$/);
    expect(first.csrf).toMatch(/^[\w-]{43}$/);
    expect(first.id).not.toBe(first.csrf);
    expect(second.id).not.toBe(first.id);
    expect(second.csrf).not.toBe(first.csrf);
  });

  it("keeps only the SHA-256 of an id as key, never the id", () => {
    const { store, id, csrf } = signedIn();

    const keys = [...(store["sessions"] as Map<string, unknown>).keys()];

    expect(keys).toEqual([createHash("sha256").update(id).digest("hex")]);
    expect(JSON.stringify([...(store["sessions"] as Map<string, unknown>)])).not.toContain(id);
    expect(csrf).not.toBe(id);
  });

  it("finds a session by its id with its token and address, and no other id", () => {
    const { store, id, csrf } = signedIn();

    expect(store.lookup(id, T0 + SECOND, ADDRESS)).toEqual({ csrf, address: ADDRESS });
    expect(store.lookup(`${id.slice(0, -1)}${id.endsWith("A") ? "B" : "A"}`, T0, ADDRESS)).toBeNull();
    expect(store.lookup(csrf, T0, ADDRESS)).toBeNull();
    expect(store.lookup(null, T0, ADDRESS)).toBeNull();
    expect(store.lookup("", T0, ADDRESS)).toBeNull();
  });

  it("never creates a session for an id it did not issue", () => {
    const store = new SessionStore();

    store.lookup("planted".padEnd(43, "x"), T0, ADDRESS);
    store.rotate("planted".padEnd(43, "x"), T0, ADDRESS);

    expect(store.size).toBe(0);
  });

  describe("idle expiry", () => {
    it("holds one second short of 30 minutes and ends at 30 minutes", () => {
      expect(SESSION_IDLE_MS).toBe(30 * MINUTE);
      const early = signedIn();
      const late = signedIn();
      const later = signedIn();

      expect(early.store.lookup(early.id, T0 + 30 * MINUTE - SECOND, ADDRESS)).not.toBeNull();
      expect(late.store.lookup(late.id, T0 + 30 * MINUTE, ADDRESS)).toBeNull();
      expect(later.store.lookup(later.id, T0 + 30 * MINUTE + SECOND, ADDRESS)).toBeNull();
    });

    it("counts from the last request, so activity keeps the session", () => {
      const { store, id } = signedIn();

      expect(store.lookup(id, T0 + 29 * MINUTE, ADDRESS)).not.toBeNull();
      expect(store.lookup(id, T0 + 58 * MINUTE, ADDRESS)).not.toBeNull();
      expect(store.lookup(id, T0 + 58 * MINUTE + 30 * MINUTE, ADDRESS)).toBeNull();
    });

    it("removes the expired session, so the id stays dead", () => {
      const { store, id } = signedIn();

      expect(store.lookup(id, T0 + 31 * MINUTE, ADDRESS)).toBeNull();

      expect(store.size).toBe(0);
      expect(store.lookup(id, T0 + 31 * MINUTE, ADDRESS)).toBeNull();
    });
  });

  describe("absolute expiry", () => {
    it("ends at 12 hours however active the session is", () => {
      expect(SESSION_ABSOLUTE_MS).toBe(12 * 60 * MINUTE);
      const { store, id } = signedIn();
      for (let at = 10; at < 12 * 60; at += 10) expect(store.lookup(id, T0 + at * MINUTE, ADDRESS)).not.toBeNull();

      expect(store.lookup(id, T0 + 12 * 60 * MINUTE - SECOND, ADDRESS)).not.toBeNull();
      expect(store.lookup(id, T0 + 12 * 60 * MINUTE, ADDRESS)).toBeNull();
    });
  });

  describe("rotate", () => {
    it("gives a new id and token and kills the old id", () => {
      const { store, id, csrf } = signedIn();

      const rotated = store.rotate(id, T0 + MINUTE, ADDRESS)!;

      expect(rotated.id).not.toBe(id);
      expect(rotated.csrf).not.toBe(csrf);
      expect(store.lookup(id, T0 + MINUTE, ADDRESS)).toBeNull();
      expect(store.lookup(rotated.id, T0 + MINUTE, ADDRESS)).toEqual({ csrf: rotated.csrf, address: ADDRESS });
      expect(store.size).toBe(1);
    });

    it("does not restart the absolute lifetime", () => {
      const { store, id } = signedIn();
      for (let at = 10; at < 11 * 60; at += 10) store.lookup(id, T0 + at * MINUTE, ADDRESS);
      const rotated = store.rotate(id, T0 + 11 * 60 * MINUTE, ADDRESS)!;
      store.lookup(rotated.id, T0 + 11 * 60 * MINUTE + 20 * MINUTE, ADDRESS);
      store.lookup(rotated.id, T0 + 11 * 60 * MINUTE + 40 * MINUTE, ADDRESS);

      expect(store.lookup(rotated.id, T0 + 12 * 60 * MINUTE - SECOND, ADDRESS)).not.toBeNull();
      expect(store.lookup(rotated.id, T0 + 12 * 60 * MINUTE, ADDRESS)).toBeNull();
    });

    it("refuses an unknown or expired session", () => {
      const { store, id } = signedIn();

      expect(store.rotate("unknown".padEnd(43, "x"), T0, ADDRESS)).toBeNull();
      expect(store.rotate(id, T0 + 31 * MINUTE, ADDRESS)).toBeNull();
    });
  });

  describe("revoking", () => {
    it("ends one session and no other", () => {
      const a = signedIn();
      const b = a.store.signIn(ADDRESS, T0, null);

      expect(a.store.revoke(a.id)).toBe(true);
      expect(a.store.revoke(a.id)).toBe(false);

      expect(a.store.lookup(a.id, T0, ADDRESS)).toBeNull();
      expect(a.store.lookup(b.id, T0, ADDRESS)).not.toBeNull();
    });

    it("ends all sessions, the own one included", () => {
      const a = signedIn();
      a.store.signIn(ADDRESS, T0, null);

      expect(a.store.revokeAll()).toBe(2);

      expect(a.store.size).toBe(0);
      expect(a.store.lookup(a.id, T0, ADDRESS)).toBeNull();
    });

    it("ends all others and keeps the own one", () => {
      const own = signedIn();
      const others = [own.store.signIn(ADDRESS, T0, null), own.store.signIn("10.0.0.2", T0, null)];

      expect(own.store.revokeOthers(own.id)).toBe(2);

      expect(own.store.lookup(own.id, T0, ADDRESS)).not.toBeNull();
      for (const other of others) expect(own.store.lookup(other.id, T0, ADDRESS)).toBeNull();
      expect(own.store.size).toBe(1);
    });

    it("keeps nothing when the id to keep is not a session", () => {
      const { store } = signedIn();

      expect(store.revokeOthers("unknown".padEnd(43, "x"))).toBe(1);
      expect(store.size).toBe(0);
    });
  });

  describe("login", () => {
    it("drops the id the request carried, so a planted id never becomes a signed-in one", () => {
      const { store, id } = signedIn();

      const fresh = store.signIn(ADDRESS, T0 + SECOND, id);

      expect(fresh.id).not.toBe(id);
      expect(store.lookup(id, T0 + SECOND, ADDRESS)).toBeNull();
      expect(store.lookup(fresh.id, T0 + SECOND, ADDRESS)).not.toBeNull();
      expect(store.size).toBe(1);
    });

    it("keeps other sessions when the carried id was never one", () => {
      const { store, id } = signedIn();

      store.signIn(ADDRESS, T0, "planted".padEnd(43, "x"));

      expect(store.lookup(id, T0, ADDRESS)).not.toBeNull();
      expect(store.size).toBe(2);
    });
  });

  describe("limit", () => {
    it("holds 20 sessions and drops the one used longest ago at the 21st", () => {
      expect(MAX_SESSIONS).toBe(20);
      const store = new SessionStore();
      const issued = Array.from({ length: 20 }, (_, i) => store.signIn(ADDRESS, T0 + i * SECOND, null));
      expect(store.size).toBe(20);
      issued.forEach((session, i) => expect(store.lookup(session.id, T0 + (20 + i) * SECOND, ADDRESS)).not.toBeNull());

      const newest = store.signIn(ADDRESS, T0 + 60 * SECOND, null);

      expect(store.size).toBe(20);
      expect(store.lookup(issued[0].id, T0 + 61 * SECOND, ADDRESS)).toBeNull();
      for (const session of issued.slice(1)) expect(store.lookup(session.id, T0 + 61 * SECOND, ADDRESS)).not.toBeNull();
      expect(store.lookup(newest.id, T0 + 61 * SECOND, ADDRESS)).not.toBeNull();
    });

    it("drops the least recently used, not the oldest by creation", () => {
      const store = new SessionStore();
      const issued = Array.from({ length: 20 }, (_, i) => store.signIn(ADDRESS, T0 + i * SECOND, null));
      store.lookup(issued[0].id, T0 + 25 * SECOND, ADDRESS);

      store.signIn(ADDRESS, T0 + 26 * SECOND, null);

      expect(store.lookup(issued[0].id, T0 + 26 * SECOND, ADDRESS)).not.toBeNull();
      expect(store.lookup(issued[1].id, T0 + 26 * SECOND, ADDRESS)).toBeNull();
    });

    it("drops expired sessions first, so a live one is not sent away", () => {
      const store = new SessionStore();
      // Past its 12 hours although used a minute ago, and so not the one used longest ago.
      const pastLimit = store.signIn(ADDRESS, T0, null);
      for (let at = 20; at <= 11 * 60 + 40; at += 20) store.lookup(pastLimit.id, T0 + at * MINUTE, ADDRESS);
      const live = Array.from({ length: 19 }, (_, i) => store.signIn(ADDRESS, T0 + (11 * 60 + 50) * MINUTE + i * SECOND, null));
      for (const session of live) store.lookup(session.id, T0 + (11 * 60 + 55) * MINUTE, ADDRESS);
      store.lookup(pastLimit.id, T0 + (11 * 60 + 58) * MINUTE, ADDRESS);
      expect(store.size).toBe(20);

      const newest = store.signIn(ADDRESS, T0 + 12 * 60 * MINUTE + SECOND, null);

      expect(store.lookup(pastLimit.id, T0 + 12 * 60 * MINUTE + SECOND, ADDRESS)).toBeNull();
      expect(store.size).toBe(19 + 1);
      for (const session of [...live, newest]) expect(store.lookup(session.id, T0 + 12 * 60 * MINUTE + SECOND, ADDRESS)).not.toBeNull();
    });
  });

  describe("address", () => {
    it("is the one the session was created from", () => {
      const { store, id } = signedIn();

      expect(store.lookup(id, T0 + SECOND, ADDRESS)).toMatchObject({ address: ADDRESS });
      expect(store.lookup(id, T0 + SECOND, "192.168.1.21")).toBeNull();
      expect(store.lookup(id, T0 + SECOND, "::ffff:192.168.1.20")).toBeNull();
    });

    it("does not keep the session alive when asked from another address", () => {
      const { store, id } = signedIn();

      expect(store.lookup(id, T0 + 29 * MINUTE, "203.0.113.7")).toBeNull();

      expect(store.lookup(id, T0 + 31 * MINUTE, ADDRESS)).toBeNull();
    });

    it("does not end the session either, so a stolen id is no way to sign the owner out", () => {
      const { store, id } = signedIn();

      expect(store.lookup(id, T0 + 5 * MINUTE, "203.0.113.7")).toBeNull();

      expect(store.lookup(id, T0 + 10 * MINUTE, ADDRESS)).not.toBeNull();
    });

    it("is checked when rotating, and a refused rotation leaves the id alive", () => {
      const { store, id } = signedIn();

      expect(store.rotate(id, T0 + SECOND, "203.0.113.7")).toBeNull();

      expect(store.lookup(id, T0 + SECOND, ADDRESS)).not.toBeNull();
      const rotated = store.rotate(id, T0 + SECOND, ADDRESS)!;
      expect(store.lookup(rotated.id, T0 + SECOND, "203.0.113.7")).toBeNull();
      expect(store.lookup(rotated.id, T0 + SECOND, ADDRESS)).not.toBeNull();
    });
  });
});

describe("cookies", () => {
  const ID = "A".repeat(43);

  it("serializes the session cookie with every attribute of __Host- and no lifetime", () => {
    expect(SESSION_COOKIE).toBe("__Host-zettel-admin");
    expect(sessionCookie(ID)).toBe(`__Host-zettel-admin=${ID}; Path=/; Secure; HttpOnly; SameSite=Strict`);
    expect(sessionCookie(ID)).not.toMatch(/Max-Age|Expires|Domain/i);
  });

  it("serializes the expired cookie with the same attributes, empty, and in the past", () => {
    expect(expiredSessionCookie()).toBe(
      "__Host-zettel-admin=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT",
    );
  });

  describe("parsing", () => {
    it("finds the id among other cookies", () => {
      expect(sessionIdFromCookie(`${SESSION_COOKIE}=${ID}`)).toBe(ID);
      expect(sessionIdFromCookie(`theme=dark; ${SESSION_COOKIE}=${ID}; lang=de`)).toBe(ID);
      expect(sessionIdFromCookie(`a=1;${SESSION_COOKIE}=${ID}`)).toBe(ID);
    });

    it("finds nothing without the cookie, and ignores unknown and look-alike cookies", () => {
      expect(sessionIdFromCookie(undefined)).toBeNull();
      expect(sessionIdFromCookie("")).toBeNull();
      expect(sessionIdFromCookie("theme=dark; lang=de")).toBeNull();
      expect(sessionIdFromCookie(`zettel-admin=${ID}`)).toBeNull();
      expect(sessionIdFromCookie(`x${SESSION_COOKIE}=${ID}`)).toBeNull();
      expect(sessionIdFromCookie(`${SESSION_COOKIE}x=${ID}`)).toBeNull();
      expect(sessionIdFromCookie(`other=${SESSION_COOKIE}=${ID}`)).toBeNull();
    });

    it("treats two cookies of the name as no session, even when both are well-formed", () => {
      expect(sessionIdFromCookie(`${SESSION_COOKIE}=${ID}; ${SESSION_COOKIE}=${"B".repeat(43)}`)).toBeNull();
      expect(sessionIdFromCookie(`${SESSION_COOKIE}=${ID}; ${SESSION_COOKIE}=${ID}`)).toBeNull();
    });

    it("accepts only the shape of an id", () => {
      expect(sessionIdFromCookie(`${SESSION_COOKIE}=`)).toBeNull();
      expect(sessionIdFromCookie(`${SESSION_COOKIE}=${"A".repeat(42)}`)).toBeNull();
      expect(sessionIdFromCookie(`${SESSION_COOKIE}=${"A".repeat(44)}`)).toBeNull();
      expect(sessionIdFromCookie(`${SESSION_COOKIE}="${ID}"`)).toBeNull();
      expect(sessionIdFromCookie(`${SESSION_COOKIE}=${"A".repeat(42)}+`)).toBeNull();
      expect(sessionIdFromCookie(`${SESSION_COOKIE}=${"A".repeat(42)}%`)).toBeNull();
    });

    it("round-trips what the store issues", () => {
      const { id } = signedIn();

      expect(sessionIdFromCookie(sessionCookie(id).split(";")[0])).toBe(id);
    });
  });
});
